import { env } from '@pobridge/config';
import { AdapterError, QUEUE_NAMES } from '@pobridge/contracts';
import { SimulatedProcessKill, createRuntime, prisma } from '@pobridge/core';
import { createAdapters } from '@pobridge/integrations';
import { logger, metrics, renderMetrics } from '@pobridge/observability';
import { createEnqueuer, createQueues, createRedis, jitteredBackoff, type AppQueues } from '@pobridge/queue';
import { DelayedError, Worker, type Job } from 'bullmq';
import express from 'express';

const redis = createRedis();
const queues = createQueues(redis);
const enqueuer = createEnqueuer(queues);
const runtime = createRuntime(enqueuer, createAdapters());

function options(concurrency: number) {
  return {
    connection: redis,
    prefix: 'pobridge',
    concurrency,
    settings: { backoffStrategy: jitteredBackoff },
  };
}

const workers = [
  new Worker(QUEUE_NAMES.discovery, async (job) => {
    await runtime.discovery.run(String(job.data.integrationId), job.data.trigger === 'MANUAL' ? 'MANUAL' : 'SCHEDULED', String(job.data.correlationId ?? job.id));
  }, options(2)),
  new Worker(QUEUE_NAMES.validation, async (job) => {
    await runtime.validation.validate(String(job.data.purchaseOrderId), String(job.data.revisionId), String(job.data.correlationId ?? job.id));
    await runtime.outbox.markProcessed(typeof job.data.outboxId === 'string' ? job.data.outboxId : undefined);
  }, options(8)),
  new Worker(
    QUEUE_NAMES.sync,
    async (job, token) => {
      try {
        await runtime.sync.execute(String(job.data.purchaseOrderId), String(job.data.revisionId), String(job.data.correlationId ?? job.id));
      } catch (error) {
        if (error instanceof AdapterError && error.code === 'RATE_LIMIT' && token) {
          await job.moveToDelayed(Date.now() + (error.retryAfterMs ?? 2000), token);
          throw new DelayedError();
        }
        throw error;
      }
    },
    { ...options(4), limiter: { max: 10, duration: 1000 } },
  ),
  new Worker(QUEUE_NAMES.reconciliation, async (job) => {
    await runtime.reconciliation.run(String(job.data.integrationId), String(job.data.correlationId ?? job.id));
    await runtime.outbox.dispatch();
  }, options(1)),
  new Worker(QUEUE_NAMES.outbox, async () => {
    await runtime.outbox.dispatch();
  }, options(1)),
  new Worker(QUEUE_NAMES.deadLetter, async (job) => {
    await persistRecovery(job, job.data.error ?? 'dead letter');
  }, options(2)),
];

const syncWorker = workers[2];
syncWorker?.on('failed', async (job, error) => {
  if (!job || error instanceof DelayedError || error instanceof SimulatedProcessKill) return;
  const attempts = job.opts.attempts ?? 1;
  if (job.attemptsMade < attempts) return;
  await runtime.sync.markExhausted(String(job.data.purchaseOrderId), String(job.data.correlationId ?? job.id), error);
  await persistRecovery(job, error instanceof Error ? error.message : 'sync failed');
  await queues[QUEUE_NAMES.deadLetter].add(
    'dead',
    { ...job.data, error: error instanceof Error ? error.message : 'sync failed', queueName: QUEUE_NAMES.sync },
    { jobId: `dlq-${job.id}` },
  );
});

for (const worker of workers) {
  worker.on('error', (error) => logger.error({ err: error, queue: worker.name }, 'worker error'));
}

async function persistRecovery(job: Job, error: string): Promise<void> {
  await prisma.manualRecovery.create({
    data: {
      brandId: typeof job.data.brandId === 'string' ? job.data.brandId : null,
      purchaseOrderId: typeof job.data.purchaseOrderId === 'string' ? job.data.purchaseOrderId : null,
      queueName: job.queueName,
      jobId: job.id ?? null,
      payload: job.data,
      error,
    },
  });
}

async function schedule(queuesToSchedule: AppQueues): Promise<void> {
  const outboxQueue = queuesToSchedule[QUEUE_NAMES.outbox];
  const discoveryQueue = queuesToSchedule[QUEUE_NAMES.discovery];
  for (const job of await outboxQueue.getRepeatableJobs()) await outboxQueue.removeRepeatableByKey(job.key);
  for (const job of await discoveryQueue.getRepeatableJobs()) await discoveryQueue.removeRepeatableByKey(job.key);
  await outboxQueue.add('dispatch', {}, { repeat: { every: 2000 } });
  const integrations = await prisma.integration.findMany({ where: { provider: 'BLINKIT', kind: 'MARKETPLACE' } });
  for (const integration of integrations) {
    await discoveryQueue.add(
      'discover',
      { integrationId: integration.id, trigger: 'SCHEDULED' },
      { repeat: { every: env.DISCOVERY_INTERVAL_MS } },
    );
  }
}

const metricsApp = express();
metricsApp.get('/metrics', async (_req, res) => {
  res.type('text/plain; version=0.0.4').send(await renderMetrics());
});
metricsApp.get('/health/live', (_req, res) => {
  res.json({ status: 'ok' });
});
metricsApp.listen(env.WORKER_METRICS_PORT);

setInterval(() => {
  void collectQueueMetrics(queues);
}, 15_000);

await runtime.sync.recoverStaleAttempts();
await schedule(queues);
await runtime.outbox.dispatch();
logger.info({ metricsPort: env.WORKER_METRICS_PORT }, 'worker listening');

async function collectQueueMetrics(all: AppQueues): Promise<void> {
  for (const [name, queue] of Object.entries(all)) {
    const counts = await queue.getJobCounts('waiting', 'delayed');
    metrics.queueDepth.set({ queue: name }, (counts.waiting ?? 0) + (counts.delayed ?? 0));
    const oldest = await queue.getJobs(['waiting'], 0, 0, true);
    const job = oldest[0];
    metrics.queueOldestAge.set({ queue: name }, job ? Math.max(0, (Date.now() - job.timestamp) / 1000) : 0);
  }
}
