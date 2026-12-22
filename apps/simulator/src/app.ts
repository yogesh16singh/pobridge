import { randomUUID } from 'node:crypto';
import { env } from '@pobridge/config';
import { sha256Json } from '@pobridge/contracts';
import { prisma } from '@pobridge/database';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { applyFault, sleep, takeFault } from './faults';

const lineSchema = z.object({
  sku: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int(),
  unitPricePaise: z.number().int(),
});

const createPoSchema = z.object({
  externalId: z.string().min(1).optional(),
  warehouseId: z.string().min(1),
  currency: z.string().default('INR'),
  orderDate: z.string().datetime().optional(),
  deliveryDate: z.string().datetime().nullable().optional(),
  status: z.enum(['open', 'confirmed', 'amended', 'cancelled', 'closed']).default('confirmed'),
  items: z.array(lineSchema).min(1),
  taxPaise: z.number().int().optional(),
});

const omsItemSchema = z.object({
  lineNumber: z.number().int().positive(),
  sku: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPricePaise: z.number().int().nonnegative(),
});

const omsWriteSchema = z.object({
  externalReference: z.string().min(1),
  warehouseId: z.string().min(1),
  currency: z.literal('INR'),
  taxPaise: z.number().int().nonnegative(),
  sourceRevision: z.number().int().positive(),
  items: z.array(omsItemSchema).min(1),
});

export function createSimulatorApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.setHeader('x-simulated-api', 'pobridge-exercise');
    next();
  });

  app.get('/blinkit/health', (_req, res) => {
    res.json({ status: 'ok', service: 'blinkit-simulator' });
  });
  app.get('/oms/health', (_req, res) => {
    res.json({ status: 'ok', service: 'oms-simulator' });
  });

  app.get('/blinkit/v1/purchase-orders', async (req, res, next) => {
    try {
      const cursor = stringOrNull(req.query.cursor);
      const fault = await takeFault('blinkit', 'list', cursor);
      if ((await applyFault(res, fault)) !== 'continue') return;
      if (!bearer(req, env.BLINKIT_API_TOKEN)) return unauthorized(res);
      const limit = clampLimit(req.query.limit);
      const updatedSince = new Date(String(req.query.updated_since ?? '1970-01-01T00:00:00.000Z'));
      const rows = await prisma.simPurchaseOrder.findMany({
        where: cursorWhere(updatedSince, cursor),
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const hasMore = rows.length > limit;
      res.json({
        data: page.map(serializePo),
        page: { next_cursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null, has_more: hasMore },
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/blinkit/v1/purchase-orders/:id', async (req, res, next) => {
    try {
      const fault = await takeFault('blinkit', 'get', null);
      if ((await applyFault(res, fault)) !== 'continue') return;
      if (!bearer(req, env.BLINKIT_API_TOKEN)) return unauthorized(res);
      const row = await prisma.simPurchaseOrder.findUnique({
        where: { externalId: param(req.params.id) },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!row) return res.status(404).json({ error: { code: 'not_found', message: 'Purchase order not found' } });
      res.json({ data: serializePo(row) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/blinkit/v1/purchase-orders', async (req, res, next) => {
    try {
      const fault = await takeFault('blinkit', 'create', null);
      const disposition = await applyFault(res, fault);
      if (disposition === 'done') return;
      if (!bearer(req, env.BLINKIT_API_TOKEN)) return unauthorized(res);
      const body = createPoSchema.parse(req.body);
      const externalId = body.externalId ?? `PO-${randomUUID().slice(0, 8)}`;
      const existing = await prisma.simPurchaseOrder.findUnique({
        where: { externalId },
        include: { items: true },
      });
      if (existing) {
        const same = sha256Json(existing.items.map((item) => ({ sku: item.sku, quantity: item.quantity, unitPricePaise: item.unitPricePaise })))
          === sha256Json(body.items.map((item) => ({ sku: item.sku, quantity: item.quantity, unitPricePaise: item.unitPricePaise })));
        if (!same) {
          return res.status(409).json({ error: { code: 'conflict', message: 'Purchase order id already exists with a different payload' } });
        }
        const full = await prisma.simPurchaseOrder.findUniqueOrThrow({
          where: { id: existing.id },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });
        return res.json({ data: serializePo(full) });
      }
      const now = new Date();
      const orderDate = body.orderDate ? new Date(body.orderDate) : now;
      const priced = price(body.items, body.taxPaise);
      const created = await prisma.simPurchaseOrder.create({
        data: {
          externalId,
          sourceRevision: 1,
          status: body.status,
          currency: body.currency,
          warehouseExternalId: body.warehouseId,
          orderDate,
          deliveryDate: body.deliveryDate === undefined ? new Date(orderDate.getTime() + 2 * 86400000) : body.deliveryDate ? new Date(body.deliveryDate) : null,
          subtotalPaise: priced.subtotal,
          taxPaise: priced.tax,
          grandTotalPaise: priced.grand,
          updatedAt: now,
          items: { create: priced.items },
        },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (disposition === 'after') await sleep(env.FAULT_DELAY_MS);
      res.status(201).json({ data: serializePo(created) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/blinkit/v1/purchase-orders/:id/amend', async (req, res, next) => {
    try {
      const fault = await takeFault('blinkit', 'amend', null);
      const disposition = await applyFault(res, fault);
      if (disposition === 'done') return;
      if (!bearer(req, env.BLINKIT_API_TOKEN)) return unauthorized(res);
      const body = z.object({
        warehouseId: z.string().min(1).optional(),
        deliveryDate: z.string().datetime().nullable().optional(),
        items: z.array(lineSchema).min(1).optional(),
      }).parse(req.body);
      const current = await prisma.simPurchaseOrder.findUnique({
        where: { externalId: param(req.params.id) },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!current) return res.status(404).json({ error: { code: 'not_found', message: 'Purchase order not found' } });
      const sourceItems = body.items ?? current.items.map((item) => ({
        sku: item.sku,
        name: item.name,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
      }));
      const priced = price(sourceItems, undefined);
      const updated = await prisma.simPurchaseOrder.update({
        where: { id: current.id },
        data: {
          sourceRevision: { increment: 1 },
          status: current.status === 'cancelled' ? 'cancelled' : 'amended',
          warehouseExternalId: body.warehouseId ?? current.warehouseExternalId,
          deliveryDate: body.deliveryDate === undefined ? current.deliveryDate : body.deliveryDate ? new Date(body.deliveryDate) : null,
          subtotalPaise: priced.subtotal,
          taxPaise: priced.tax,
          grandTotalPaise: priced.grand,
          updatedAt: new Date(),
          items: { deleteMany: {}, create: priced.items },
        },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (disposition === 'after') await sleep(env.FAULT_DELAY_MS);
      res.json({ data: serializePo(updated) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/blinkit/v1/purchase-orders/:id/cancel', async (req, res, next) => {
    try {
      const fault = await takeFault('blinkit', 'cancel', null);
      const disposition = await applyFault(res, fault);
      if (disposition === 'done') return;
      if (!bearer(req, env.BLINKIT_API_TOKEN)) return unauthorized(res);
      const current = await prisma.simPurchaseOrder.findUnique({ where: { externalId: param(req.params.id) } });
      if (!current) return res.status(404).json({ error: { code: 'not_found', message: 'Purchase order not found' } });
      const updated = await prisma.simPurchaseOrder.update({
        where: { id: current.id },
        data: { status: 'cancelled', sourceRevision: { increment: 1 }, updatedAt: new Date() },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (disposition === 'after') await sleep(env.FAULT_DELAY_MS);
      res.json({ data: serializePo(updated) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/oms/v1/products', async (req, res, next) => {
    try {
      if (!bearer(req, env.OMS_API_TOKEN)) return unauthorized(res);
      const products = await prisma.simProduct.findMany({ orderBy: { sku: 'asc' } });
      res.json({ data: products });
    } catch (error) {
      next(error);
    }
  });

  app.get('/oms/v1/warehouses', async (req, res, next) => {
    try {
      if (!bearer(req, env.OMS_API_TOKEN)) return unauthorized(res);
      const warehouses = await prisma.simWarehouse.findMany({ orderBy: { name: 'asc' } });
      res.json({ data: warehouses });
    } catch (error) {
      next(error);
    }
  });

  app.post('/oms/v1/orders', async (req, res, next) => {
    try {
      await handleOmsWrite(req, res, 'create');
    } catch (error) {
      next(error);
    }
  });

  app.patch('/oms/v1/orders/:id', async (req, res, next) => {
    try {
      await handleOmsWrite(req, res, 'amend');
    } catch (error) {
      next(error);
    }
  });

  app.post('/oms/v1/orders/:id/cancel', async (req, res, next) => {
    try {
      const fault = await takeFault('oms', 'cancel', null);
      const disposition = await applyFault(res, fault);
      if (disposition === 'done') return;
      if (!bearer(req, env.OMS_API_TOKEN)) return unauthorized(res);
      const key = req.header('idempotency-key');
      if (!key) return res.status(400).json({ error: { code: 'missing_idempotency_key', message: 'Idempotency-Key is required' } });
      const hash = sha256Json({ operation: 'cancel', omsOrderId: param(req.params.id) });
      const result = await withIdempotency(key, hash, async (tx) => {
        const order = await tx.simOrder.findUnique({
          where: { omsOrderId: param(req.params.id) },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });
        if (!order) return { code: 404, body: { error: { code: 'not_found', message: 'Order not found' } } };
        const updated = await tx.simOrder.update({
          where: { id: order.id },
          data: { status: 'CANCELLED', updatedAt: new Date() },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });
        return { code: 200, body: { data: serializeOrder(updated) }, orderId: updated.id };
      });
      if (disposition === 'after') await sleep(env.FAULT_DELAY_MS);
      res.status(result.code).json(result.body);
    } catch (error) {
      next(error);
    }
  });

  app.get('/oms/v1/orders/:id', async (req, res, next) => {
    try {
      const fault = await takeFault('oms', 'get', null);
      if ((await applyFault(res, fault)) !== 'continue') return;
      if (!bearer(req, env.OMS_API_TOKEN)) return unauthorized(res);
      const order = await prisma.simOrder.findUnique({
        where: { omsOrderId: param(req.params.id) },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!order) return res.status(404).json({ error: { code: 'not_found', message: 'Order not found' } });
      res.json({ data: serializeOrder(order) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/oms/v1/orders', async (req, res, next) => {
    try {
      const cursor = stringOrNull(req.query.cursor);
      const fault = await takeFault('oms', 'list', cursor);
      if ((await applyFault(res, fault)) !== 'continue') return;
      if (!bearer(req, env.OMS_API_TOKEN)) return unauthorized(res);
      const externalReference = stringOrNull(req.query.external_reference);
      if (externalReference) {
        const order = await prisma.simOrder.findUnique({
          where: { externalReference },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });
        return res.json({ data: order ? serializeOrder(order) : null });
      }
      const limit = clampLimit(req.query.limit);
      const rows = await prisma.simOrder.findMany({
        where: cursor ? cursorWhere(new Date(0), cursor) : {},
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const hasMore = rows.length > limit;
      res.json({
        data: page.map(serializeOrder),
        page: { next_cursor: hasMore && last ? encodeCursor(last.updatedAt, last.id) : null, has_more: hasMore },
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/sim/admin/faults', async (req, res, next) => {
    try {
      if (!admin(req, res)) return;
      const body = z.object({
        target: z.enum(['blinkit', 'oms']),
        operation: z.string().min(1),
        fault: z.enum([
          'RATE_LIMIT',
          'SERVER_ERROR',
          'UNAVAILABLE',
          'TIMEOUT_BEFORE_COMMIT',
          'TIMEOUT_AFTER_COMMIT',
          'EXPIRED_AUTH',
          'INVALID_RESPONSE',
          'PARTIAL_PAGINATION',
        ]),
        times: z.number().int().positive().max(20).default(1),
        retryAfterSeconds: z.number().int().positive().max(60).default(2),
      }).parse(req.body);
      const fault = await prisma.simFault.create({
        data: {
          target: body.target,
          operation: body.operation,
          fault: body.fault,
          remaining: body.times,
          retryAfterSeconds: body.retryAfterSeconds,
        },
      });
      res.status(201).json({ data: { id: fault.id, remaining: fault.remaining } });
    } catch (error) {
      next(error);
    }
  });

  app.post('/sim/admin/reset', async (req, res, next) => {
    try {
      if (!admin(req, res)) return;
      await prisma.$transaction([
        prisma.simIdempotencyKey.deleteMany(),
        prisma.simFault.deleteMany(),
        prisma.simOrderItem.deleteMany(),
        prisma.simOrder.deleteMany(),
        prisma.simPurchaseOrderItem.deleteMany(),
        prisma.simPurchaseOrder.deleteMany(),
      ]);
      res.json({ data: { reset: true } });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/sim/admin/orders', async (req, res, next) => {
    try {
      if (!admin(req, res)) return;
      const body = z.object({ externalReference: z.string().min(1) }).parse(req.body);
      const order = await prisma.simOrder.findUnique({ where: { externalReference: body.externalReference } });
      if (order) {
        await prisma.simIdempotencyKey.deleteMany({ where: { orderId: order.id } });
        await prisma.simOrder.delete({ where: { id: order.id } });
      }
      res.json({ data: { deleted: body.externalReference } });
    } catch (error) {
      next(error);
    }
  });

  app.patch('/sim/admin/orders/:id', async (req, res, next) => {
    try {
      if (!admin(req, res)) return;
      const body = z.object({
        quantity: z.number().int().positive().optional(),
        unitPricePaise: z.number().int().nonnegative().optional(),
        warehouseId: z.string().min(1).optional(),
      }).parse(req.body);
      const order = await prisma.simOrder.findUnique({
        where: { omsOrderId: param(req.params.id) },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!order) return res.status(404).json({ error: { code: 'not_found', message: 'Order not found' } });
      const items = order.items.map((item) => ({
        lineNumber: item.lineNumber,
        sku: item.sku,
        name: item.name,
        quantity: body.quantity ?? item.quantity,
        unitPricePaise: body.unitPricePaise ?? item.unitPricePaise,
        lineTotalPaise: (body.quantity ?? item.quantity) * (body.unitPricePaise ?? item.unitPricePaise),
      }));
      const subtotal = items.reduce((sum, item) => sum + item.lineTotalPaise, 0);
      const updated = await prisma.simOrder.update({
        where: { id: order.id },
        data: {
          warehouseId: body.warehouseId ?? order.warehouseId,
          subtotalPaise: subtotal,
          grandTotalPaise: subtotal + order.taxPaise,
          updatedAt: new Date(),
          items: { deleteMany: {}, create: items },
        },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      res.json({ data: serializeOrder(updated) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/sim/admin/stats', async (req, res, next) => {
    try {
      if (!admin(req, res)) return;
      const [purchaseOrders, orders] = await Promise.all([
        prisma.simPurchaseOrder.count(),
        prisma.simOrder.count(),
      ]);
      res.json({ data: { purchaseOrders, orders } });
    } catch (error) {
      next(error);
    }
  });

  app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: { code: 'invalid_request', message: error.issues[0]?.message ?? 'Invalid request' } });
      return;
    }
    const known = error as { status?: number; body?: unknown };
    if (known.status && known.body) {
      res.status(known.status).json(known.body);
      return;
    }
    res.status(500).json({ error: { code: 'server_error', message: 'Simulator request failed' } });
  });

  return app;
}

async function handleOmsWrite(req: Request, res: Response, operation: 'create' | 'amend'): Promise<void> {
  const fault = await takeFault('oms', operation, null);
  const disposition = await applyFault(res, fault);
  if (disposition === 'done') return;
  if (!bearer(req, env.OMS_API_TOKEN)) return unauthorized(res);
  const key = req.header('idempotency-key');
  if (!key) {
    res.status(400).json({ error: { code: 'missing_idempotency_key', message: 'Idempotency-Key is required' } });
    return;
  }
  const body = omsWriteSchema.parse(req.body);
  const hash = sha256Json(body);
  const result = await withIdempotency(key, hash, async (tx) => {
    const subtotal = body.items.reduce((sum, item) => sum + item.quantity * item.unitPricePaise, 0);
    const items = body.items.map((item) => ({
      lineNumber: item.lineNumber,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: item.quantity * item.unitPricePaise,
    }));
    if (operation === 'create') {
      const duplicate = await tx.simOrder.findUnique({ where: { externalReference: body.externalReference } });
      if (duplicate) {
        return {
          code: 409,
          body: { error: { code: 'duplicate_reference', message: 'An order with this external reference already exists' } },
        };
      }
      const created = await tx.simOrder.create({
        data: {
          omsOrderId: `OMS-${randomUUID().slice(0, 8)}`,
          externalReference: body.externalReference,
          status: 'OPEN',
          warehouseId: body.warehouseId,
          currency: 'INR',
          subtotalPaise: subtotal,
          taxPaise: body.taxPaise,
          grandTotalPaise: subtotal + body.taxPaise,
          sourceRevision: body.sourceRevision,
          payload: body,
          updatedAt: new Date(),
          items: { create: items },
        },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      return { code: 201, body: { data: serializeOrder(created) }, orderId: created.id };
    }
    const order = await tx.simOrder.findUnique({ where: { omsOrderId: param(req.params.id) } });
    if (!order) return { code: 404, body: { error: { code: 'not_found', message: 'Order not found' } } };
    const updated = await tx.simOrder.update({
      where: { id: order.id },
      data: {
        warehouseId: body.warehouseId,
        subtotalPaise: subtotal,
        taxPaise: body.taxPaise,
        grandTotalPaise: subtotal + body.taxPaise,
        sourceRevision: body.sourceRevision,
        payload: body,
        updatedAt: new Date(),
        items: { deleteMany: {}, create: items },
      },
      include: { items: { orderBy: { lineNumber: 'asc' } } },
    });
    return { code: 200, body: { data: serializeOrder(updated) }, orderId: updated.id };
  });
  if (disposition === 'after') await sleep(env.FAULT_DELAY_MS);
  res.status(result.code).json(result.body);
}

async function withIdempotency(
  key: string,
  hash: string,
  write: (
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  ) => Promise<{ code: number; body: unknown; orderId?: string }>,
): Promise<{ code: number; body: unknown }> {
  const existing = await prisma.simIdempotencyKey.findUnique({ where: { key } });
  if (existing) {
    if (existing.requestHash !== hash) {
      return {
        code: 409,
        body: { error: { code: 'idempotency_conflict', message: 'This idempotency key was already used with a different payload' } },
      };
    }
    return { code: existing.responseCode, body: existing.responseBody };
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const again = await tx.simIdempotencyKey.findUnique({ where: { key } });
      if (again) {
        if (again.requestHash !== hash) {
          return {
            code: 409,
            body: { error: { code: 'idempotency_conflict', message: 'This idempotency key was already used with a different payload' } },
          };
        }
        return { code: again.responseCode, body: again.responseBody };
      }
      const result = await write(tx);
      if (result.code < 400) {
        await tx.simIdempotencyKey.create({
          data: {
            key,
            requestHash: hash,
            responseCode: result.code,
            responseBody: result.body as object,
            orderId: result.orderId,
          },
        });
      }
      return result;
    });
  } catch (error) {
    const replay = await prisma.simIdempotencyKey.findUnique({ where: { key } });
    if (replay && replay.requestHash === hash) return { code: replay.responseCode, body: replay.responseBody };
    throw error;
  }
}

function price(items: Array<{ sku: string; name: string; quantity: number; unitPricePaise: number }>, taxOverride?: number) {
  const priced = items.map((item, index) => ({
    lineNumber: index + 1,
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    unitPricePaise: item.unitPricePaise,
    lineTotalPaise: item.quantity * item.unitPricePaise,
  }));
  const subtotal = priced.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const tax = taxOverride ?? Math.floor((subtotal * 5) / 100);
  return { items: priced, subtotal, tax, grand: subtotal + tax };
}

function serializePo(po: {
  externalId: string;
  sourceRevision: number;
  status: string;
  currency: string;
  warehouseExternalId: string;
  orderDate: Date;
  deliveryDate: Date | null;
  subtotalPaise: number;
  taxPaise: number;
  grandTotalPaise: number;
  updatedAt: Date;
  items: Array<{ lineNumber: number; sku: string; name: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }>;
}) {
  return {
    id: po.externalId,
    revision: po.sourceRevision,
    status: po.status,
    currency: po.currency,
    warehouse_id: po.warehouseExternalId,
    order_date: po.orderDate.toISOString(),
    delivery_date: po.deliveryDate ? po.deliveryDate.toISOString() : null,
    subtotal_paise: po.subtotalPaise,
    tax_paise: po.taxPaise,
    grand_total_paise: po.grandTotalPaise,
    updated_at: po.updatedAt.toISOString(),
    items: po.items.map((item) => ({
      line_number: item.lineNumber,
      sku: item.sku,
      product_name: item.name,
      quantity: item.quantity,
      unit_price_paise: item.unitPricePaise,
      line_total_paise: item.lineTotalPaise,
    })),
  };
}

function serializeOrder(order: {
  omsOrderId: string;
  externalReference: string;
  status: string;
  warehouseId: string;
  currency: string;
  subtotalPaise: number;
  taxPaise: number;
  grandTotalPaise: number;
  sourceRevision: number;
  updatedAt: Date;
  items: Array<{ lineNumber: number; sku: string; name: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }>;
}) {
  return {
    id: order.omsOrderId,
    externalReference: order.externalReference,
    status: order.status,
    warehouseId: order.warehouseId,
    currency: order.currency,
    subtotalPaise: order.subtotalPaise,
    taxPaise: order.taxPaise,
    grandTotalPaise: order.grandTotalPaise,
    sourceRevision: order.sourceRevision,
    updatedAt: order.updatedAt.toISOString(),
    items: order.items.map((item) => ({
      lineNumber: item.lineNumber,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      lineTotalPaise: item.lineTotalPaise,
    })),
  };
}

function encodeCursor(updatedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: updatedAt.toISOString(), id }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { t: string; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { t?: string; id?: string };
    if (!parsed.t || !parsed.id) return null;
    return { t: parsed.t, id: parsed.id };
  } catch {
    return null;
  }
}

function cursorWhere(updatedSince: Date, cursor: string | null) {
  const decoded = cursor ? decodeCursor(cursor) : null;
  if (!decoded) return { updatedAt: { gte: updatedSince } };
  const at = new Date(decoded.t);
  return {
    AND: [
      { updatedAt: { gte: updatedSince } },
      { OR: [{ updatedAt: { gt: at } }, { AND: [{ updatedAt: at }, { id: { gt: decoded.id } }] }] },
    ],
  };
}

function clampLimit(value: unknown): number {
  const parsed = Number(value ?? 50);
  if (!Number.isFinite(parsed)) return 50;
  return Math.min(100, Math.max(1, Math.floor(parsed)));
}

function bearer(req: Request, expected: string): boolean {
  return req.header('authorization') === `Bearer ${expected}`;
}

function unauthorized(res: Response): void {
  res.status(401).json({ error: { code: 'unauthorized', message: 'Invalid simulator token' } });
}

function admin(req: Request, res: Response): boolean {
  if (!env.demoMode || !env.demoFaultsEnabled) {
    res.status(404).json({ error: { code: 'not_found', message: 'Demo controls are disabled' } });
    return false;
  }
  if (req.header('x-demo-admin-token') !== env.DEMO_ADMIN_TOKEN) {
    res.status(401).json({ error: { code: 'unauthorized', message: 'Invalid demo admin token' } });
    return false;
  }
  return true;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function param(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}
