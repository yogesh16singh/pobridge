import { randomUUID } from 'node:crypto';
import { env } from '@pobridge/config';
import { QUEUE_NAMES, type JobEnqueuer } from '@pobridge/contracts';
import { CATALOG, WAREHOUSES, prisma } from '@pobridge/database';
import { ForbiddenError } from '../domain/errors';
import type { DiscoveryService } from './discoveryService';
import type { ReconciliationService } from './reconciliationService';

function resolveSimulatorBaseUrl(provider: string, stored: string): string {
  const configured = provider === 'BLINKIT' ? env.BLINKIT_BASE_URL : provider === 'MOCK_OMS' ? env.OMS_BASE_URL : null;
  if (!configured) return stored;
  try {
    if (['localhost', '127.0.0.1', 'simulator'].includes(new URL(stored).hostname)) return configured;
  } catch {
    return stored;
  }
  return stored;
}

export class DemoService {
  constructor(
    private readonly enqueuer: JobEnqueuer,
    private readonly discovery: DiscoveryService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  assertEnabled(): void {
    if (!env.demoMode) throw new ForbiddenError('Demo Lab is disabled');
  }

  async seedValidPurchaseOrders(): Promise<{ created: number; externalIds: string[] }> {
    this.assertEnabled();
    const externalIds: string[] = [];
    for (let index = 0; index < 40; index += 1) {
      const product = CATALOG[index % CATALOG.length];
      const warehouse = WAREHOUSES[index % WAREHOUSES.length];
      if (!product || !warehouse) continue;
      const quantity = (index % 5) + 1;
      const externalId = `PO-${String(index + 1).padStart(4, '0')}`;
      externalIds.push(externalId);
      await this.createSimulatedPo({
        externalId,
        warehouseId: warehouse.marketplaceWarehouseId,
        items: [{ sku: product.marketplaceSku, name: product.name, quantity, unitPricePaise: product.unitPricePaise }],
      });
    }
    const runId = await this.discover();
    return { created: externalIds.length, externalIds, ...{ discoveryRunId: runId } };
  }

  async repeatBatch(): Promise<{ discoveryRunId: string }> {
    this.assertEnabled();
    return { discoveryRunId: await this.discover() };
  }

  async simulateMissingOrders(): Promise<{ removed: string[]; reconciliationRunId: string }> {
    this.assertEnabled();
    const links = await prisma.omsOrderLink.findMany({
      where: { purchaseOrder: { brand: { slug: 'northstar' } } },
      orderBy: { linkedAt: 'asc' },
      take: 2,
    });
    const removed: string[] = [];
    for (const link of links) {
      await this.admin('/sim/admin/orders', {
        method: 'DELETE',
        body: JSON.stringify({ externalReference: link.externalReference }),
      });
      removed.push(link.externalReference);
    }
    const integration = await this.blinkit();
    const reconciliationRunId = await this.reconciliation.run(integration.id, randomUUID());
    return { removed, reconciliationRunId };
  }

  async unknownSku(): Promise<{ externalId: string; discoveryRunId: string }> {
    this.assertEnabled();
    const externalId = `PO-UNKNOWN-${Date.now()}`;
    await this.createSimulatedPo({
      externalId,
      warehouseId: 'BLR-WH-1',
      items: [{ sku: 'BK-NOT-IN-CATALOG', name: 'Unmapped sample item', quantity: 2, unitPricePaise: 1500 }],
    });
    return { externalId, discoveryRunId: await this.discover() };
  }

  async invalidQuantity(): Promise<{ externalId: string; discoveryRunId: string }> {
    this.assertEnabled();
    const externalId = `PO-BADQTY-${Date.now()}`;
    await this.createSimulatedPo({
      externalId,
      warehouseId: 'BLR-WH-1',
      items: [{ sku: 'BK-RICE-1', name: 'Basmati rice 1kg', quantity: 0, unitPricePaise: 14200 }],
    });
    return { externalId, discoveryRunId: await this.discover() };
  }

  async injectFault(input: {
    target: 'blinkit' | 'oms';
    operation: string;
    fault: string;
    times?: number;
    retryAfterSeconds?: number;
  }): Promise<unknown> {
    this.assertEnabled();
    if (!env.demoFaultsEnabled) throw new ForbiddenError('Fault injection is disabled');
    return this.admin('/sim/admin/faults', {
      method: 'POST',
      body: JSON.stringify({
        target: input.target,
        operation: input.operation,
        fault: input.fault,
        times: input.times ?? 1,
        retryAfterSeconds: input.retryAfterSeconds ?? 1,
      }),
    });
  }

  async amendLatest(): Promise<{ externalId: string; discoveryRunId: string }> {
    this.assertEnabled();
    const po = await prisma.purchaseOrder.findFirst({
      where: { brand: { slug: 'northstar' }, marketplaceStatus: { not: 'CANCELLED' } },
      orderBy: { updatedAt: 'desc' },
      include: { currentRevision: { include: { items: true } } },
    });
    if (!po?.currentRevision) throw new ForbiddenError('Create a purchase order before amending one');
    const item = po.currentRevision.items[0];
    if (!item) throw new ForbiddenError('The purchase order has no lines');
    await this.blinkitRequest(`/v1/purchase-orders/${po.externalPoId}/amend`, {
      method: 'POST',
      body: JSON.stringify({
        items: [
          {
            sku: item.marketplaceSku,
            name: item.name,
            quantity: item.quantity + 1,
            unitPricePaise: item.unitPricePaise,
          },
        ],
      }),
    });
    return { externalId: po.externalPoId, discoveryRunId: await this.discover() };
  }

  async cancelLatest(): Promise<{ externalId: string; discoveryRunId: string }> {
    this.assertEnabled();
    const po = await prisma.purchaseOrder.findFirst({
      where: { brand: { slug: 'northstar' }, marketplaceStatus: { not: 'CANCELLED' }, status: { in: ['SYNCED', 'RECONCILED'] } },
      orderBy: { updatedAt: 'asc' },
    });
    if (!po) throw new ForbiddenError('Synchronize a purchase order before cancelling one');
    await this.blinkitRequest(`/v1/purchase-orders/${po.externalPoId}/cancel`, { method: 'POST' });
    return { externalId: po.externalPoId, discoveryRunId: await this.discover() };
  }

  async reconcile(): Promise<{ reconciliationRunId: string }> {
    this.assertEnabled();
    const integration = await this.blinkit();
    return { reconciliationRunId: await this.reconciliation.run(integration.id, randomUUID()) };
  }

  async reset(): Promise<{ reset: true }> {
    this.assertEnabled();
    await this.admin('/sim/admin/reset', { method: 'POST' });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('pobridge.allow_audit_reset', 'on', true)`;
      // Block concurrent workers from inserting attempts or approvals while revisions are removed.
      await tx.$executeRaw`
        LOCK TABLE
          app."ReconciliationIssue", app."ReconciliationRun", app."Exception", app."Approval",
          app."ProcessingAttempt", app."ManualRecovery", app."OutboxEvent", app."OmsOrderLink",
          app."PurchaseOrder", app."PurchaseOrderItem", app."PurchaseOrderRevision",
          app."SyncRun", app."SyncCheckpoint", app."AuditEvent"
        IN ACCESS EXCLUSIVE MODE
      `;
      await tx.reconciliationIssue.deleteMany();
      await tx.reconciliationRun.deleteMany();
      await tx.exception.deleteMany();
      await tx.approval.deleteMany();
      await tx.processingAttempt.deleteMany();
      await tx.manualRecovery.deleteMany();
      await tx.outboxEvent.deleteMany();
      await tx.omsOrderLink.deleteMany();
      await tx.purchaseOrder.updateMany({ data: { currentRevisionId: null } });
      await tx.purchaseOrderItem.deleteMany();
      await tx.purchaseOrderRevision.deleteMany();
      await tx.purchaseOrder.deleteMany();
      await tx.syncRun.deleteMany();
      await tx.syncCheckpoint.deleteMany();
      await tx.auditEvent.deleteMany();
    });
    return { reset: true };
  }

  private async discover(): Promise<string> {
    const integration = await this.blinkit();
    await this.enqueuer.enqueue(
      QUEUE_NAMES.discovery,
      { integrationId: integration.id, trigger: 'MANUAL', correlationId: randomUUID() },
      { jobId: `discover:${integration.id}:${Date.now()}` },
    );
    return this.discovery.run(integration.id, 'MANUAL', randomUUID());
  }

  private async blinkit() {
    const integration = await prisma.integration.findFirst({
      where: { brand: { slug: 'northstar' }, provider: 'BLINKIT', kind: 'MARKETPLACE' },
    });
    if (!integration) throw new Error('Blinkit integration is not seeded');
    return integration;
  }

  private async createSimulatedPo(body: unknown): Promise<void> {
    await this.blinkitRequest('/v1/purchase-orders', { method: 'POST', body: JSON.stringify(body) });
  }

  private async blinkitRequest(path: string, init: RequestInit): Promise<unknown> {
    const integration = await this.blinkit();
    const response = await fetch(`${resolveSimulatorBaseUrl(integration.provider, integration.baseUrl)}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${integration.credentialToken}`,
        'content-type': 'application/json',
      },
    });
    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(payload?.error?.message ?? `Simulator request failed (${response.status})`);
    return payload;
  }

  private async admin(path: string, init: RequestInit): Promise<unknown> {
    const integration = await this.blinkit();
    const origin = new URL(resolveSimulatorBaseUrl(integration.provider, integration.baseUrl)).origin;
    const response = await fetch(`${origin}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-demo-admin-token': env.DEMO_ADMIN_TOKEN,
      },
    });
    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(payload?.error?.message ?? `Simulator admin request failed (${response.status})`);
    return payload;
  }
}
