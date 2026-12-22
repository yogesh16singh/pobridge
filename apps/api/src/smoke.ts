import { QUEUE_NAMES, type JobEnqueuer, type QueueName } from '@pobridge/contracts';
import { createRuntime, prisma } from '@pobridge/core';
import { createAdapters } from '@pobridge/integrations';

const jobs: Array<{ queue: QueueName; data: Record<string, unknown> }> = [];
const enqueuer: JobEnqueuer = {
  async enqueue(queue, data) {
    jobs.push({ queue, data });
  },
};

const runtime = createRuntime(enqueuer, createAdapters());

async function drain(): Promise<void> {
  for (let guard = 0; guard < 20; guard += 1) {
    await runtime.outbox.dispatch();
    if (jobs.length === 0) return;
    const batch = jobs.splice(0, jobs.length);
    for (const job of batch) {
      if (job.queue === QUEUE_NAMES.validation) {
        await runtime.validation.validate(
          String(job.data.purchaseOrderId),
          String(job.data.revisionId),
          String(job.data.correlationId ?? 'smoke'),
        );
        await runtime.outbox.markProcessed(typeof job.data.outboxId === 'string' ? job.data.outboxId : undefined);
      } else if (job.queue === QUEUE_NAMES.sync) {
        await runtime.sync.execute(
          String(job.data.purchaseOrderId),
          String(job.data.revisionId),
          String(job.data.correlationId ?? 'smoke'),
        );
      }
    }
  }
  throw new Error(`pipeline did not settle: ${JSON.stringify(jobs)}`);
}

const integration = await prisma.integration.findFirstOrThrow({
  where: { provider: 'BLINKIT', kind: 'MARKETPLACE' },
});
const created = await fetch(`${integration.baseUrl}/v1/purchase-orders`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${integration.credentialToken}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify({
    externalId: 'PO-SMOKE-1',
    warehouseId: 'BLR-WH-1',
    items: [{ sku: 'BK-RICE-1', name: 'Basmati rice 1kg', quantity: 3, unitPricePaise: 14200 }],
  }),
});
if (!created.ok) throw new Error(await created.text());
await runtime.discovery.run(integration.id, 'MANUAL', 'smoke-correlation');
await drain();
const runId = await runtime.reconciliation.run(integration.id, 'smoke-reconcile');
const [orders, po, run] = await Promise.all([
  prisma.simOrder.findMany(),
  prisma.purchaseOrder.findFirst({ where: { externalPoId: 'PO-SMOKE-1' }, include: { omsLink: true, attempts: true } }),
  prisma.reconciliationRun.findUnique({ where: { id: runId }, include: { issues: true } }),
]);
console.log(JSON.stringify({
  orders: orders.length,
  status: po?.status,
  omsOrderId: po?.omsLink?.omsOrderId,
  attempts: po?.attempts.map((attempt) => attempt.status),
  reconciliation: run?.status,
  issues: run?.issues.map((issue) => issue.type),
}, null, 2));
await prisma.$disconnect();
