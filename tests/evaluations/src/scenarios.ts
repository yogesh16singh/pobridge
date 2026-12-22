import assert from 'node:assert/strict';
import { normalizeBlinkitPurchaseOrder } from '@pobridge/contracts';
import { ConflictError, ForbiddenError, prisma } from '@pobridge/core';
import { CATALOG } from '@pobridge/database';
import request from 'supertest';
import { signSession } from '../../../apps/api/src/auth';
import {
  amendSimPo,
  cancelSimPo,
  createSimPo,
  injectFault,
  patchSimOrder,
  type EvalContext,
} from '../../support/stack';

type Scenario = { id: string; name: string; run: (ctx: EvalContext) => Promise<void> };

export const scenarios: Scenario[] = [
  { id: '01', name: 'Importing 40 valid POs', run: importForty },
  { id: '02', name: 'Duplicate marketplace deliveries', run: duplicateDeliveries },
  { id: '03', name: 'Concurrent workers', run: concurrentWorkers },
  { id: '04', name: 'Two missing OMS orders', run: twoMissing },
  { id: '05', name: 'Unknown SKU', run: unknownSku },
  { id: '06', name: 'Invalid quantity', run: invalidQuantity },
  { id: '07', name: 'Rate limiting', run: rateLimit },
  { id: '08', name: 'Temporary API failure', run: temporaryFailure },
  { id: '09', name: 'Timeout after remote commit', run: timeoutAfterCommit },
  { id: '10', name: 'Worker restart after remote commit', run: workerRestart },
  { id: '11', name: 'Redis interruption and outbox recovery', run: redisRecovery },
  { id: '12', name: 'Amended PO', run: amendedPo },
  { id: '13', name: 'Cancelled PO', run: cancelledPo },
  { id: '14', name: 'Quantity and price discrepancies', run: discrepancies },
  { id: '15', name: 'Partial pagination failure', run: partialPagination },
  { id: '16', name: 'Expired integration authentication', run: expiredAuth },
  { id: '17', name: 'Stale revisions', run: staleRevision },
  { id: '18', name: 'Outdated approvals', run: outdatedApproval },
  { id: '19', name: 'Cross-brand access attempts', run: crossBrand },
  { id: '20', name: 'Incomplete reconciliation scans', run: incompleteReconciliation },
];

async function importForty(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  const seeded = await ctx.runtime.demo.seedValidPurchaseOrders();
  assert.equal(seeded.created, 40);
  await ctx.drain();
  const brand = await northstar();
  const orders = await prisma.purchaseOrder.findMany({ where: { brandId: brand.id }, include: { omsLink: true } });
  assert.equal(orders.length, 40, statusSummary(orders));
  assert.ok(orders.every((order) => order.status === 'SYNCED' || order.status === 'RECONCILED'));
  const remote = await prisma.simOrder.findMany({ include: { items: true } });
  assert.equal(remote.length, 40);
  assert.equal(new Set(remote.map((order) => order.externalReference)).size, 40);
  for (const order of remote) {
    assert.equal(order.currency, 'INR');
    assert.equal(order.status, 'OPEN');
    assert.equal(order.grandTotalPaise, order.subtotalPaise + order.taxPaise);
    for (const item of order.items) {
      assert.equal(item.lineTotalPaise, item.quantity * item.unitPricePaise);
      assert.ok(item.quantity > 0);
    }
  }
  const sample = remote.find((order) => order.externalReference.endsWith(':PO-0001'));
  const product = CATALOG[0];
  assert.ok(sample && product);
  assert.equal(sample.items[0]?.sku, product.omsSku);
  assert.equal(sample.items[0]?.quantity, 1);
  assert.equal(sample.items[0]?.unitPricePaise, product.unitPricePaise);
  const checkpoint = await prisma.syncCheckpoint.findUnique({ where: { integrationId: integration.id } });
  assert.ok(checkpoint, 'checkpoint was not advanced after a complete scan');
  const succeeded = await prisma.syncRun.aggregate({
    where: { integrationId: integration.id, status: 'SUCCEEDED' },
    _sum: { posIngested: true },
  });
  assert.equal(succeeded._sum.posIngested, 40);
  const synced = await prisma.auditEvent.count({ where: { brandId: brand.id, action: 'po.synced' } });
  assert.ok(synced >= 40, `expected synced audit events, saw ${synced}`);
}

async function duplicateDeliveries(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  for (let index = 1; index <= 5; index += 1) {
    await createSimPo({ externalId: `DUP-${index}` });
  }
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const before = await prisma.simOrder.count();
  assert.equal(before, 5);
  const second = await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  const run = await prisma.syncRun.findUnique({ where: { id: second } });
  assert.equal(run?.status, 'SUCCEEDED');
  assert.ok((run?.duplicates ?? 0) >= 5, `expected duplicate deliveries, saw ${run?.duplicates}`);
  assert.equal(run?.posIngested, 0);
  await ctx.drain();
  assert.equal(await prisma.simOrder.count(), 5);
  assert.equal(await prisma.purchaseOrder.count({ where: { externalPoId: { startsWith: 'DUP-' } } }), 5);

  const po = await loadPo('DUP-1');
  const revision = po.currentRevision;
  assert.ok(revision);
  const raw = structuredClone(revision.rawPayload) as { items: Array<{ product_name: string }> };
  const first = raw.items[0];
  assert.ok(first);
  first.product_name = 'Tampered duplicate payload';
  const outcome = await ctx.runtime.discovery.ingestNormalized(integration, normalizeBlinkitPurchaseOrder(raw), 'conflict-check');
  assert.equal(outcome, 'conflict');
  const fresh = await loadPo('DUP-1');
  assert.equal(fresh.status, 'MANUAL_REVIEW');
  const exception = await prisma.exception.findFirst({ where: { purchaseOrderId: fresh.id, type: 'CONFLICTING_REVISION', status: 'OPEN' } });
  assert.ok(exception);
  assert.equal(await prisma.purchaseOrderRevision.count({ where: { purchaseOrderId: fresh.id } }), 1);
  assert.equal(await prisma.simOrder.count(), 5);
}

async function concurrentWorkers(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await Promise.all(Array.from({ length: 8 }, (_value, index) => createSimPo({ externalId: `CONC-${index + 1}`, quantity: index + 1 })));
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const remote = await prisma.simOrder.findMany();
  assert.equal(remote.length, 8);
  assert.equal(new Set(remote.map((order) => order.externalReference)).size, 8);
  const local = await prisma.purchaseOrder.count({ where: { externalPoId: { startsWith: 'CONC-' }, status: 'SYNCED' } });
  assert.equal(local, 8);
}

async function twoMissing(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await ctx.runtime.demo.seedValidPurchaseOrders();
  await ctx.drain();
  assert.equal(await prisma.simOrder.count(), 40);
  const removed = await ctx.runtime.demo.simulateMissingOrders();
  assert.equal(removed.removed.length, 2);
  const run = await prisma.reconciliationRun.findUnique({ where: { id: removed.reconciliationRunId }, include: { issues: true } });
  assert.equal(run?.status, 'COMPLETE');
  const missing = run?.issues.filter((issue) => issue.type === 'MISSING_OMS_ORDER') ?? [];
  assert.ok(missing.length >= 2, `expected missing-order issues, saw ${missing.length}`);
  assert.ok((run?.repairsEnqueued ?? 0) >= 2);
  await ctx.drain();
  const remote = await prisma.simOrder.findMany();
  assert.equal(remote.length, 40);
  assert.equal(new Set(remote.map((order) => order.externalReference)).size, 40);
  for (const reference of removed.removed) {
    assert.ok(remote.some((order) => order.externalReference === reference));
  }
}

async function unknownSku(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await createSimPo({ externalId: 'UNKNOWN-1', sku: 'BK-NOT-IN-CATALOG', name: 'Unmapped sample item' });
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const po = await loadPo('UNKNOWN-1');
  assert.equal(po.status, 'MANUAL_REVIEW');
  const exception = await prisma.exception.findFirst({ where: { purchaseOrderId: po.id, type: 'UNKNOWN_SKU', status: 'OPEN' } });
  assert.ok(exception);
  assert.equal(exception.actual, 'BK-NOT-IN-CATALOG');
  assert.equal(await prisma.simOrder.count(), 0);
}

async function invalidQuantity(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await createSimPo({ externalId: 'BADQTY-1', quantity: 0 });
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const po = await loadPo('BADQTY-1');
  assert.equal(po.status, 'REJECTED');
  const exception = await prisma.exception.findFirst({ where: { purchaseOrderId: po.id, type: 'INVALID_QUANTITY', status: 'OPEN' } });
  assert.ok(exception);
  assert.equal(await prisma.simOrder.count(), 0);
}

async function rateLimit(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await injectFault({ target: 'oms', operation: 'create', fault: 'RATE_LIMIT', times: 1, retryAfterSeconds: 1 });
  await runSingle(ctx, 'RATE-1');
  const po = await loadPo('RATE-1');
  assert.equal(po.status, 'SYNCED');
  const failed = await prisma.processingAttempt.findFirst({ where: { purchaseOrderId: po.id, status: 'FAILED' } });
  assert.match(failed?.error ?? '', /rate limit/i);
  assert.equal(await prisma.simOrder.count(), 1);
}

async function temporaryFailure(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await injectFault({ target: 'oms', operation: 'create', fault: 'SERVER_ERROR', times: 1 });
  await runSingle(ctx, 'TEMP-1');
  const po = await loadPo('TEMP-1');
  assert.equal(po.status, 'SYNCED');
  const failed = await prisma.processingAttempt.count({ where: { purchaseOrderId: po.id, status: 'FAILED' } });
  assert.ok(failed >= 1);
  assert.equal(await prisma.simOrder.count(), 1);
  const order = await prisma.simOrder.findFirst({ include: { items: true } });
  assert.equal(order?.items[0]?.sku, 'RI-BAS-1');
  assert.equal(order?.items[0]?.quantity, 2);
}

async function timeoutAfterCommit(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await injectFault({ target: 'oms', operation: 'create', fault: 'TIMEOUT_AFTER_COMMIT', times: 1 });
  await runSingle(ctx, 'TIMEOUT-1');
  const po = await loadPo('TIMEOUT-1');
  assert.equal(po.status, 'SYNCED');
  assert.ok(po.omsLink);
  const lookups = await prisma.processingAttempt.count({ where: { purchaseOrderId: po.id, operation: 'LOOKUP', status: 'SUCCEEDED' } });
  assert.ok(lookups >= 1, 'ambiguous timeout was not resolved by an external-reference lookup');
  assert.equal(await prisma.simOrder.count(), 1);
}

async function workerRestart(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  process.env.POBRIDGE_CRASH_AFTER_REMOTE = '1';
  try {
    await runSingle(ctx, 'CRASH-1');
  } finally {
    delete process.env.POBRIDGE_CRASH_AFTER_REMOTE;
  }
  const po = await loadPo('CRASH-1');
  assert.equal(po.status, 'SYNCED');
  assert.equal(await prisma.simOrder.count(), 1);
  const lookups = await prisma.processingAttempt.count({ where: { purchaseOrderId: po.id, operation: 'LOOKUP' } });
  assert.ok(lookups >= 1, 'restart did not look the order up before writing local state');
}

async function redisRecovery(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await ctx.pause();
  try {
    for (let index = 1; index <= 3; index += 1) await createSimPo({ externalId: `RECOVER-${index}` });
    await ctx.runtime.discovery.run(integration.id, 'MANUAL');
    await ctx.runtime.outbox.dispatch();
    const published = await prisma.outboxEvent.count({ where: { status: 'PUBLISHED', processedAt: null } });
    assert.ok(published >= 3, `outbox did not publish before the interruption, saw ${published}`);
    assert.equal(await prisma.simOrder.count(), 0);
    for (const queue of Object.values(ctx.queues)) {
      const jobs = await queue.getJobs(['waiting', 'delayed', 'paused']);
      for (const job of jobs) {
        // Scheduled repeat jobs cannot be removed as ordinary jobs, and they are not outbox work.
        if (job.repeatJobKey || String(job.id).startsWith('repeat:')) continue;
        await job.remove();
      }
    }
    await prisma.outboxEvent.updateMany({
      where: { status: 'PUBLISHED', processedAt: null },
      data: { publishedAt: new Date(Date.now() - 60_000) },
    });
  } finally {
    await ctx.resume();
  }
  await ctx.drain();
  assert.equal(await prisma.simOrder.count(), 3);
  assert.equal(await prisma.purchaseOrder.count({ where: { externalPoId: { startsWith: 'RECOVER-' }, status: 'SYNCED' } }), 3);
}

async function amendedPo(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await runSingle(ctx, 'AMEND-1');
  const before = await prisma.simOrder.findFirst({ include: { items: true } });
  assert.equal(before?.items[0]?.quantity, 2);
  const po = await loadPo('AMEND-1');
  const item = po.currentRevision?.items[0];
  assert.ok(item);
  await amendSimPo('AMEND-1', [{ sku: item.marketplaceSku, name: item.name, quantity: item.quantity + 1, unitPricePaise: item.unitPricePaise }]);
  await ctx.runtime.discovery.run((await blinkit()).id, 'MANUAL');
  await ctx.drain();
  const waiting = await loadPo('AMEND-1');
  assert.equal(waiting.status, 'NEEDS_APPROVAL');
  assert.equal(waiting.latestSourceRevision, 2);
  const unchanged = await prisma.simOrder.findFirst({ include: { items: true } });
  assert.equal(unchanged?.items[0]?.quantity, 2);
  const approval = await prisma.approval.findFirst({ where: { purchaseOrderId: waiting.id, status: 'PENDING', operation: 'AMEND_ORDER' } });
  assert.ok(approval);
  await assert.rejects(
    async () => ctx.runtime.approvals.decide(await actor('operator@northstar.demo'), approval.id, 'APPROVED'),
    ForbiddenError,
  );
  await ctx.runtime.approvals.decide(await actor('approver@northstar.demo'), approval.id, 'APPROVED');
  await ctx.drain();
  const after = await prisma.simOrder.findFirst({ include: { items: true } });
  assert.equal(after?.items[0]?.quantity, 3);
  assert.equal(await prisma.simOrder.count(), 1);
  assert.equal((await loadPo('AMEND-1')).status, 'SYNCED');
}

async function cancelledPo(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await runSingle(ctx, 'CANCEL-1');
  await cancelSimPo('CANCEL-1');
  await ctx.runtime.discovery.run((await blinkit()).id, 'MANUAL');
  await ctx.drain();
  const waiting = await loadPo('CANCEL-1');
  assert.equal(waiting.status, 'NEEDS_APPROVAL');
  assert.equal(waiting.marketplaceStatus, 'CANCELLED');
  const approval = await prisma.approval.findFirst({ where: { purchaseOrderId: waiting.id, status: 'PENDING', operation: 'CANCEL_ORDER' } });
  assert.ok(approval);
  const stillOpen = await prisma.simOrder.findFirst();
  assert.equal(stillOpen?.status, 'OPEN');
  await ctx.runtime.approvals.decide(await actor('approver@northstar.demo'), approval.id, 'APPROVED');
  await ctx.drain();
  assert.equal((await loadPo('CANCEL-1')).status, 'CANCELLED');
  assert.equal((await prisma.simOrder.findFirst())?.status, 'CANCELLED');
  assert.equal(await prisma.simOrder.count(), 1);
}

async function discrepancies(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  await runSingle(ctx, 'DIFF-1');
  const linked = await loadPo('DIFF-1');
  assert.ok(linked.omsLink);
  await patchSimOrder(linked.omsLink.omsOrderId, { quantity: 9, unitPricePaise: 100, warehouseId: 'OMS-DEL' });
  const runId = await ctx.runtime.reconciliation.run((await blinkit()).id);
  const run = await prisma.reconciliationRun.findUnique({ where: { id: runId }, include: { issues: true } });
  assert.equal(run?.status, 'COMPLETE');
  assert.equal(run?.repairsEnqueued, 0);
  const types = new Set(run?.issues.map((issue) => issue.type));
  assert.ok(types.has('QUANTITY_MISMATCH'));
  assert.ok(types.has('PRICE_MISMATCH'));
  assert.ok(types.has('WAREHOUSE_MISMATCH'));
  const issue = run?.issues.find((row) => row.type === 'QUANTITY_MISMATCH');
  assert.ok(issue?.expected);
  assert.ok(issue?.actual);
  const remote = await prisma.simOrder.findFirst({ include: { items: true } });
  assert.equal(remote?.items[0]?.quantity, 9);
  assert.equal(remote?.items[0]?.unitPricePaise, 100);
  assert.equal((await loadPo('DIFF-1')).status, 'SYNCED');
}

async function partialPagination(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  const count = 51;
  for (let index = 1; index <= count; index += 1) await createSimPo({ externalId: `PAGE-${String(index).padStart(3, '0')}` });
  const before = await prisma.syncCheckpoint.findUnique({ where: { integrationId: integration.id } });
  await injectFault({ target: 'blinkit', operation: 'list', fault: 'PARTIAL_PAGINATION', times: 1 });
  await assert.rejects(() => ctx.runtime.discovery.run(integration.id, 'MANUAL'));
  const run = await prisma.syncRun.findFirst({ where: { integrationId: integration.id }, orderBy: { startedAt: 'desc' } });
  assert.equal(run?.status, 'INCOMPLETE');
  assert.equal(run?.posSeen, 50);
  const after = await prisma.syncCheckpoint.findUnique({ where: { integrationId: integration.id } });
  assert.equal(after?.watermark?.toISOString() ?? null, before?.watermark?.toISOString() ?? null);
}

async function expiredAuth(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  const before = await prisma.syncCheckpoint.findUnique({ where: { integrationId: integration.id } });
  await injectFault({ target: 'blinkit', operation: 'list', fault: 'EXPIRED_AUTH', times: 1 });
  await assert.rejects(() => ctx.runtime.discovery.run(integration.id, 'MANUAL'));
  const run = await prisma.syncRun.findFirst({ where: { integrationId: integration.id }, orderBy: { startedAt: 'desc' } });
  assert.equal(run?.status, 'INCOMPLETE');
  const fresh = await prisma.integration.findUnique({ where: { id: integration.id } });
  assert.equal(fresh?.health, 'UNAVAILABLE');
  const after = await prisma.syncCheckpoint.findUnique({ where: { integrationId: integration.id } });
  assert.equal(after?.watermark?.toISOString() ?? null, before?.watermark?.toISOString() ?? null);
  assert.equal(await prisma.purchaseOrder.count(), 0);
}

async function staleRevision(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await runSingle(ctx, 'STALE-1');
  const original = await loadPo('STALE-1');
  const item = original.currentRevision?.items[0];
  const rawRevision = original.currentRevision?.rawPayload;
  assert.ok(item && rawRevision);
  await amendSimPo('STALE-1', [{ sku: item.marketplaceSku, name: item.name, quantity: item.quantity + 1, unitPricePaise: item.unitPricePaise }]);
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const current = await loadPo('STALE-1');
  assert.equal(current.latestSourceRevision, 2);
  const outcome = await ctx.runtime.discovery.ingestNormalized(integration, normalizeBlinkitPurchaseOrder(rawRevision), 'stale-check');
  assert.equal(outcome, 'stale');
  const fresh = await loadPo('STALE-1');
  assert.equal(fresh.latestSourceRevision, 2);
  assert.equal(await prisma.purchaseOrderRevision.count({ where: { purchaseOrderId: fresh.id } }), 2);
  const audit = await prisma.auditEvent.findFirst({ where: { entityId: fresh.id, action: 'po.revision_stale_ignored' } });
  assert.ok(audit);
}

async function outdatedApproval(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await runSingle(ctx, 'OLD-1');
  let po = await loadPo('OLD-1');
  let item = po.currentRevision?.items[0];
  assert.ok(item);
  await amendSimPo('OLD-1', [{ sku: item.marketplaceSku, name: item.name, quantity: 3, unitPricePaise: item.unitPricePaise }]);
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const first = await prisma.approval.findFirst({ where: { purchaseOrderId: po.id, sourceRevision: 2, operation: 'AMEND_ORDER' } });
  assert.equal(first?.status, 'PENDING');
  po = await loadPo('OLD-1');
  item = po.currentRevision?.items[0];
  assert.ok(item);
  await amendSimPo('OLD-1', [{ sku: item.marketplaceSku, name: item.name, quantity: 4, unitPricePaise: item.unitPricePaise }]);
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
  const invalidated = await prisma.approval.findFirst({ where: { id: first?.id } });
  assert.equal(invalidated?.status, 'INVALIDATED');
  await assert.rejects(
    async () => ctx.runtime.approvals.decide(await actor('approver@northstar.demo'), String(first?.id), 'APPROVED'),
    ConflictError,
  );
  const remote = await prisma.simOrder.findFirst({ include: { items: true } });
  assert.equal(remote?.items[0]?.quantity, 2);
  const replacement = await prisma.approval.findFirst({ where: { purchaseOrderId: po.id, status: 'PENDING', sourceRevision: 3 } });
  assert.ok(replacement);
}

async function crossBrand(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  await createSimPo({ externalId: 'SECRET-1' });
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  const po = await loadPo('SECRET-1');
  const north = await actor('operator@northstar.demo');
  const south = await actor('operator@southwind.demo');
  await request(ctx.app)
    .get(`/api/purchase-orders/${po.id}`)
    .set('authorization', `Bearer ${signSession(north)}`)
    .expect(200);
  await request(ctx.app)
    .get(`/api/purchase-orders/${po.id}`)
    .set('authorization', `Bearer ${signSession(south)}`)
    .expect(404);
  const foreign = await request(ctx.app)
    .get('/api/purchase-orders')
    .set('authorization', `Bearer ${signSession(south)}`)
    .expect(200);
  assert.equal(foreign.body.page.total, 0);
}

async function incompleteReconciliation(ctx: EvalContext): Promise<void> {
  await ctx.reset();
  const integration = await blinkit();
  for (let index = 1; index <= 51; index += 1) await createSimPo({ externalId: `SCAN-${String(index).padStart(3, '0')}` });
  await injectFault({ target: 'blinkit', operation: 'list', fault: 'PARTIAL_PAGINATION', times: 1 });
  const runId = await ctx.runtime.reconciliation.run(integration.id);
  const run = await prisma.reconciliationRun.findUnique({ where: { id: runId }, include: { issues: true } });
  assert.equal(run?.status, 'INCOMPLETE');
  assert.equal(run?.repairsEnqueued, 0);
  assert.equal(run?.issues.length, 0);
  assert.equal(await prisma.purchaseOrder.count(), 0);
  assert.equal(await prisma.simOrder.count(), 0);
}

async function runSingle(ctx: EvalContext, externalId: string): Promise<void> {
  const integration = await blinkit();
  await createSimPo({ externalId });
  await ctx.runtime.discovery.run(integration.id, 'MANUAL');
  await ctx.drain();
}

async function northstar() {
  const brand = await prisma.brand.findUnique({ where: { slug: 'northstar' } });
  assert.ok(brand, 'Northstar brand is not seeded');
  return brand;
}

async function blinkit() {
  const integration = await prisma.integration.findFirst({
    where: { brand: { slug: 'northstar' }, provider: 'BLINKIT', kind: 'MARKETPLACE' },
  });
  assert.ok(integration, 'Blinkit integration is not seeded');
  return integration;
}

async function loadPo(externalId: string) {
  const po = await prisma.purchaseOrder.findFirst({
    where: { externalPoId: externalId, brand: { slug: 'northstar' } },
    include: { currentRevision: { include: { items: true } }, omsLink: true },
  });
  assert.ok(po, `Purchase order ${externalId} was not persisted`);
  return po;
}

async function actor(email: string) {
  const user = await prisma.user.findUnique({ where: { email }, include: { memberships: true } });
  const membership = user?.memberships[0];
  assert.ok(user && membership, `Missing seeded user ${email}`);
  return { userId: user.id, brandId: membership.brandId, role: membership.role };
}

function statusSummary(orders: Array<{ status: string }>): string {
  const counts = new Map<string, number>();
  for (const order of orders) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
  return [...counts.entries()].map(([status, count]) => `${status}=${count}`).join(', ');
}
