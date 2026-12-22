import { randomUUID } from 'node:crypto';
import { env } from '@pobridge/config';
import { ConflictError, ForbiddenError, NotFoundError, type Runtime } from '@pobridge/core';
import { verifyPassword, prisma } from '@pobridge/database';
import { logger, renderMetrics, requestContext } from '@pobridge/observability';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { actorOf, requireActor, signSession } from './auth';

export function createApp(runtime: Runtime, ready: () => Promise<boolean>) {
  const app = express();
  app.disable('x-powered-by');
  const allowedOrigins = env.WEB_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  app.use(cors({ origin: allowedOrigins, allowedHeaders: ['authorization', 'content-type', 'x-correlation-id'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    const correlationId = req.header('x-correlation-id') ?? randomUUID();
    res.setHeader('x-correlation-id', correlationId);
    requestContext.run({ correlationId }, () => next());
  });

  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/health/ready', async (_req, res) => {
    try {
      const ok = await ready();
      res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'unavailable' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.get('/metrics', async (_req, res) => {
    res.type('text/plain; version=0.0.4').send(await renderMetrics());
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
      const user = await prisma.user.findUnique({
        where: { email: body.email.toLowerCase() },
        include: { memberships: true },
      });
      const membership = user?.memberships[0];
      if (!user || !membership || !verifyPassword(body.password, user.passwordHash)) {
        res.status(401).json({ error: { code: 'unauthorized', message: 'Email or password is incorrect' } });
        return;
      }
      const actor = { userId: user.id, brandId: membership.brandId, role: membership.role };
      res.json({
        token: signSession(actor),
        user: { id: user.id, name: user.name, email: user.email, role: membership.role, brandId: membership.brandId },
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/me', requireActor, async (_req, res, next) => {
    try {
      const actor = actorOf(res);
      const user = await prisma.user.findUnique({ where: { id: actor.userId } });
      const brand = await prisma.brand.findUnique({ where: { id: actor.brandId } });
      res.json({
        user: {
          id: user?.id,
          name: user?.name,
          email: user?.email,
          role: actor.role,
          brandId: actor.brandId,
        },
        brand,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/overview', requireActor, async (_req, res, next) => {
    try {
      res.json(await runtime.queries.overview(actorOf(res).brandId));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/purchase-orders', requireActor, async (req, res, next) => {
    try {
      const query = z.object({
        q: z.string().optional(),
        status: z.string().optional(),
        page: z.coerce.number().int().positive().default(1),
        pageSize: z.coerce.number().int().positive().max(100).default(20),
      }).parse(req.query);
      res.json(await runtime.queries.listPurchaseOrders(actorOf(res).brandId, query));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/purchase-orders/:id', requireActor, async (req, res, next) => {
    try {
      res.json(await runtime.queries.purchaseOrder(actorOf(res).brandId, param(req.params.id)));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/purchase-orders/:id/retry', requireActor, async (req, res, next) => {
    try {
      await runtime.approvals.retry(actorOf(res), param(req.params.id));
      await runtime.outbox.dispatch();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/exceptions', requireActor, async (req, res, next) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      res.json({ data: await runtime.queries.listExceptions(actorOf(res).brandId, status) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/exceptions/:id/resolve-sku', requireActor, async (req, res, next) => {
    try {
      const body = z.object({ omsProductId: z.string().min(1), note: z.string().optional() }).parse(req.body);
      await runtime.approvals.resolveSku(actorOf(res), param(req.params.id), body.omsProductId, body.note);
      await runtime.outbox.dispatch();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/exceptions/:id/notes', requireActor, async (req, res, next) => {
    try {
      const body = z.object({ note: z.string().min(1) }).parse(req.body);
      await runtime.approvals.addNote(actorOf(res), param(req.params.id), body.note);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/exceptions/:id/investigate', requireActor, async (req, res, next) => {
    try {
      res.json(await runtime.agent.investigate(actorOf(res).brandId, param(req.params.id)));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/approvals', requireActor, async (_req, res, next) => {
    try {
      res.json({ data: await runtime.queries.listApprovals(actorOf(res).brandId) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/approvals/:id/decision', requireActor, async (req, res, next) => {
    try {
      const body = z.object({ decision: z.enum(['APPROVED', 'REJECTED']) }).parse(req.body);
      await runtime.approvals.decide(actorOf(res), param(req.params.id), body.decision);
      await runtime.outbox.dispatch();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/reconciliation/runs', requireActor, async (_req, res, next) => {
    try {
      res.json({ data: await runtime.queries.listReconciliation(actorOf(res).brandId) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/reconciliation/trigger', requireActor, async (_req, res, next) => {
    try {
      const integration = await blinkit(actorOf(res).brandId);
      const reconciliationRunId = await runtime.reconciliation.run(integration.id);
      await runtime.outbox.dispatch();
      res.json({ reconciliationRunId });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/reconciliation/issues/:id/repair', requireActor, async (req, res, next) => {
    try {
      await runtime.approvals.repairMissing(actorOf(res), param(req.params.id));
      await runtime.outbox.dispatch();
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/integrations', requireActor, async (_req, res, next) => {
    try {
      res.json({ data: await runtime.queries.listIntegrations(actorOf(res).brandId) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/integrations/:id/history', requireActor, async (req, res, next) => {
    try {
      res.json(await runtime.queries.syncHistory(actorOf(res).brandId, param(req.params.id)));
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/integrations/:id/mode', requireActor, async (req, res, next) => {
    try {
      const body = z.object({ mode: z.enum(['SHADOW', 'ACTIVE', 'PAUSED']) }).parse(req.body);
      await runtime.approvals.setMode(actorOf(res), param(req.params.id), body.mode);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/integrations/:id/sync', requireActor, async (req, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: { id: param(req.params.id), brandId: actorOf(res).brandId, provider: 'BLINKIT' },
      });
      if (!integration) throw new NotFoundError('Integration not found');
      const runId = await runtime.discovery.run(integration.id, 'MANUAL');
      await runtime.outbox.dispatch();
      res.json({ runId });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/integrations/:id/health', requireActor, async (req, res, next) => {
    try {
      const integration = await prisma.integration.findFirst({
        where: { id: param(req.params.id), brandId: actorOf(res).brandId },
      });
      if (!integration) throw new NotFoundError('Integration not found');
      const health =
        integration.provider === 'BLINKIT'
          ? await runtime.adapters.marketplaceFor(integration).health()
          : integration.provider === 'MOCK_OMS'
            ? await runtime.adapters.omsFor(integration).health()
            : { ok: false, detail: 'Amazon customer orders are not part of the procurement sync.' };
      await prisma.integration.update({
        where: { id: integration.id },
        data: {
          health: health.ok ? 'HEALTHY' : 'UNAVAILABLE',
          lastHealthAt: new Date(),
          lastError: health.ok ? null : health.detail,
        },
      });
      res.json(health);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/audit', requireActor, async (req, res, next) => {
    try {
      const query = z.object({
        q: z.string().optional(),
        page: z.coerce.number().int().positive().default(1),
        pageSize: z.coerce.number().int().positive().max(100).default(25),
      }).parse(req.query);
      res.json(await runtime.queries.listAudit(actorOf(res).brandId, query));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/catalog', requireActor, async (_req, res, next) => {
    try {
      const products = await prisma.simProduct.findMany({ orderBy: { name: 'asc' } });
      res.json({ data: products.map((product) => ({ omsProductId: product.omsProductId, omsSku: product.sku, name: product.name })) });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/amazon/sample', requireActor, async (_req, res, next) => {
    try {
      const orders = await runtime.adapters.amazonExample().listOrders();
      res.json({
        note: 'These are sample Amazon customer orders. They are not Blinkit procurement purchase orders and are not synchronized by the PO engine.',
        data: orders,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/demo/seed-pos', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.seedValidPurchaseOrders();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/repeat-batch', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.repeatBatch();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/missing-orders', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.simulateMissingOrders();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/unknown-sku', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.unknownSku();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/invalid-quantity', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.invalidQuantity();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/fault', requireActor, async (req, res, next) => {
    try {
      const body = z.object({
        target: z.enum(['blinkit', 'oms']),
        operation: z.string().min(1),
        fault: z.string().min(1),
        times: z.number().int().positive().optional(),
        retryAfterSeconds: z.number().int().positive().optional(),
      }).parse(req.body);
      res.json(await runtime.demo.injectFault(body));
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/amend', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.amendLatest();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/cancel', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.cancelLatest();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/reconcile', requireActor, async (_req, res, next) => {
    try {
      const result = await runtime.demo.reconcile();
      await runtime.outbox.dispatch();
      res.json(result);
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/demo/reset', requireActor, async (_req, res, next) => {
    try {
      res.json(await runtime.demo.reset());
    } catch (error) {
      next(error);
    }
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: { code: 'invalid_request', message: error.issues[0]?.message ?? 'Invalid request' } });
      return;
    }
    if (error instanceof NotFoundError) {
      res.status(404).json({ error: { code: 'not_found', message: error.message } });
      return;
    }
    if (error instanceof ForbiddenError) {
      res.status(403).json({ error: { code: 'forbidden', message: error.message } });
      return;
    }
    if (error instanceof ConflictError) {
      res.status(409).json({ error: { code: 'conflict', message: error.message } });
      return;
    }
    logger.error({ err: error }, 'request failed');
    res.status(500).json({ error: { code: 'server_error', message: 'Request failed' } });
  });

  return app;
}

async function blinkit(brandId: string) {
  const integration = await prisma.integration.findFirst({
    where: { brandId, provider: 'BLINKIT', kind: 'MARKETPLACE' },
  });
  if (!integration) throw new NotFoundError('Blinkit integration not found');
  return integration;
}

function param(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}
