import './load-env';
import { execSync } from 'node:child_process';
import { createServer } from 'node:net';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '@pobridge/config';
import { AdapterError, QUEUE_NAMES } from '@pobridge/contracts';
import { SimulatedProcessKill, createRuntime, prisma, type Runtime } from '@pobridge/core';
import { createAdapters } from '@pobridge/integrations';
import { createEnqueuer, createQueues, createRedis, jitteredBackoff, type AppQueues } from '@pobridge/queue';
import { DelayedError, Worker, type Job } from 'bullmq';
import type { Express } from 'express';
import type IORedis from 'ioredis';
import { createApp } from '../../apps/api/src/app';
import { createSimulatorApp } from '../../apps/simulator/src/app';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export type EvalContext = {
  runtime: Runtime;
  app: Express;
  redis: IORedis;
  queues: AppQueues;
  reset: () => Promise<void>;
  drain: (timeoutMs?: number) => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
};

const BUSY = ['DISCOVERED', 'VALIDATING', 'READY_TO_SYNC', 'SYNCING', 'RETRY_PENDING', 'UNKNOWN_OUTCOME'] as const;

let current: { ctx: EvalContext; cleanup: () => Promise<void> } | null = null;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startStack(): Promise<EvalContext> {
  if (current) return current.ctx;
  execSync('pnpm --filter @pobridge/database migrate', { cwd: root, stdio: 'inherit' });
  execSync('pnpm --filter @pobridge/database seed', { cwd: root, stdio: 'inherit' });
  await prisma.$queryRaw`SELECT 1`;

  const redis = createRedis();
  if ((await redis.ping()) !== 'PONG') throw new Error('Redis did not respond. Start it with pnpm dev:infra.');
  const queues = createQueues(redis);
  const workerConnections: IORedis[] = [];
  const runtime = createRuntime(createEnqueuer(queues), createAdapters());
  const servers: Server[] = [];

  if (await portFree(env.SIMULATOR_PORT)) {
    const simulator = createSimulatorApp();
    servers.push(await listen(simulator, env.SIMULATOR_PORT));
  }
  const app = createApp(runtime, async () => {
    await prisma.$queryRaw`SELECT 1`;
    return (await redis.ping()) === 'PONG';
  });
  if (await portFree(env.API_PORT)) servers.push(await listen(app, env.API_PORT));

  const workers = [
    new Worker(
      QUEUE_NAMES.discovery,
      async (job) => {
        await runtime.discovery.run(
          String(job.data.integrationId),
          job.data.trigger === 'MANUAL' ? 'MANUAL' : 'SCHEDULED',
          String(job.data.correlationId ?? job.id),
        );
      },
      workerOptions(openWorkerRedis(workerConnections)),
    ),
    new Worker(
      QUEUE_NAMES.validation,
      async (job) => {
        await runtime.validation.validate(
          String(job.data.purchaseOrderId),
          String(job.data.revisionId),
          String(job.data.correlationId ?? job.id),
        );
        await runtime.outbox.markProcessed(typeof job.data.outboxId === 'string' ? job.data.outboxId : undefined);
      },
      workerOptions(openWorkerRedis(workerConnections)),
    ),
    new Worker(
      QUEUE_NAMES.sync,
      async (job, token) => {
        try {
          await runtime.sync.execute(
            String(job.data.purchaseOrderId),
            String(job.data.revisionId),
            String(job.data.correlationId ?? job.id),
          );
        } catch (error) {
          if (error instanceof AdapterError && error.code === 'RATE_LIMIT' && token) {
            await job.moveToDelayed(Date.now() + (error.retryAfterMs ?? 1000), token);
            throw new DelayedError();
          }
          throw error;
        }
      },
      { ...workerOptions(openWorkerRedis(workerConnections)), concurrency: 4, limiter: { max: 20, duration: 1000 } },
    ),
    new Worker(
      QUEUE_NAMES.sync,
      async (job, token) => {
        try {
          await runtime.sync.execute(
            String(job.data.purchaseOrderId),
            String(job.data.revisionId),
            String(job.data.correlationId ?? job.id),
          );
        } catch (error) {
          if (error instanceof AdapterError && error.code === 'RATE_LIMIT' && token) {
            await job.moveToDelayed(Date.now() + (error.retryAfterMs ?? 1000), token);
            throw new DelayedError();
          }
          throw error;
        }
      },
      { ...workerOptions(openWorkerRedis(workerConnections)), concurrency: 4 },
    ),
    new Worker(
      QUEUE_NAMES.reconciliation,
      async (job) => {
        await runtime.reconciliation.run(String(job.data.integrationId), String(job.data.correlationId ?? job.id));
        await runtime.outbox.dispatch();
      },
      workerOptions(openWorkerRedis(workerConnections)),
    ),
    new Worker(QUEUE_NAMES.outbox, async () => runtime.outbox.dispatch(), workerOptions(openWorkerRedis(workerConnections))),
  ];

  const syncWorkers = workers.filter((worker) => worker.name === QUEUE_NAMES.sync);
  for (const syncWorker of syncWorkers) {
    syncWorker.on('failed', async (job, error) => {
      if (!job || error instanceof DelayedError || error instanceof SimulatedProcessKill) return;
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade < attempts) return;
      await runtime.sync.markExhausted(String(job.data.purchaseOrderId), String(job.data.correlationId ?? job.id), error);
      await persistRecovery(job, error instanceof Error ? error.message : 'sync failed');
    });
  }

  async function pause(): Promise<void> {
    await Promise.all(workers.map((worker) => worker.pause()));
  }
  async function resume(): Promise<void> {
    await Promise.all(workers.map((worker) => worker.resume()));
  }
  async function reset(): Promise<void> {
    await pause();
    for (const queue of Object.values(queues)) {
      await queue.drain(true).catch(() => undefined);
      const jobs = await queue.getJobs(['waiting', 'delayed', 'paused', 'failed', 'completed']);
      await Promise.all(jobs.map((job) => job.remove().catch(() => undefined)));
    }
    await runtime.demo.reset();
    await prisma.integration.updateMany({
      where: { provider: { in: ['BLINKIT', 'MOCK_OMS'] } },
      data: { mode: 'ACTIVE', health: 'UNKNOWN', lastError: null },
    });
    await resume();
  }
  async function drain(timeoutMs = 90_000): Promise<void> {
    const started = Date.now();
    let last = '';
    while (Date.now() - started < timeoutMs) {
      await runtime.outbox.dispatch();
      const counts = await Promise.all(
        Object.values(queues).map(async (queue) => {
          const countsForQueue = await queue.getJobCounts('waiting', 'active', 'delayed', 'paused');
          // Repeatable schedules stay in the delayed set between runs. They are not pending purchase-order work.
          const delayed = await queue.getJobs(['delayed']);
          const scheduled = delayed.filter((job) => Boolean(job.repeatJobKey) || String(job.id).startsWith('repeat:')).length;
          return (
            (countsForQueue.waiting ?? 0) +
            (countsForQueue.active ?? 0) +
            Math.max(0, (countsForQueue.delayed ?? 0) - scheduled) +
            (countsForQueue.paused ?? 0)
          );
        }),
      );
      const queued = counts.reduce((sum, count) => sum + count, 0);
      const outbox = await prisma.outboxEvent.count({
        where: { processedAt: null, status: { in: ['PENDING', 'PUBLISHED'] } },
      });
      const busy = await prisma.purchaseOrder.count({ where: { status: { in: [...BUSY] } } });
      last = `queued=${queued} outbox=${outbox} busy=${busy}`;
      if (queued === 0 && outbox === 0 && busy === 0) return;
      await sleep(250);
    }
    throw new Error(`Timed out waiting for the pipeline to settle (${last})`);
  }

  const ctx: EvalContext = { runtime, app, redis, queues, reset, drain, pause, resume };
  current = {
    ctx,
    cleanup: async () => {
      await Promise.all(workers.map((worker) => worker.close()));
      await Promise.all(Object.values(queues).map((queue) => queue.close()));
      await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
      await Promise.all([redis, ...workerConnections].map((connection) => connection.quit().catch(() => undefined)));
      await prisma.$disconnect();
      current = null;
    },
  };
  await waitFor(`http://127.0.0.1:${env.SIMULATOR_PORT}/blinkit/health`);
  return ctx;
}

export async function stopStack(): Promise<void> {
  if (!current) return;
  await current.cleanup();
}

export async function createSimPo(input: {
  externalId: string;
  sku?: string;
  name?: string;
  quantity?: number;
  unitPricePaise?: number;
  warehouseId?: string;
}): Promise<void> {
  const response = await fetch(`${env.BLINKIT_BASE_URL}/v1/purchase-orders`, {
    method: 'POST',
    headers: jsonHeaders(env.BLINKIT_API_TOKEN),
    body: JSON.stringify({
      externalId: input.externalId,
      warehouseId: input.warehouseId ?? 'BLR-WH-1',
      items: [
        {
          sku: input.sku ?? 'BK-RICE-1',
          name: input.name ?? 'Basmati rice 1kg',
          quantity: input.quantity ?? 2,
          unitPricePaise: input.unitPricePaise ?? 14_200,
        },
      ],
    }),
  });
  if (!response.ok) throw new Error(`Simulator create failed (${response.status}): ${await response.text()}`);
}

export async function amendSimPo(
  externalId: string,
  items: Array<{ sku: string; name: string; quantity: number; unitPricePaise: number }>,
): Promise<void> {
  const response = await fetch(`${env.BLINKIT_BASE_URL}/v1/purchase-orders/${externalId}/amend`, {
    method: 'POST',
    headers: jsonHeaders(env.BLINKIT_API_TOKEN),
    body: JSON.stringify({ items }),
  });
  if (!response.ok) throw new Error(`Simulator amend failed (${response.status}): ${await response.text()}`);
}

export async function cancelSimPo(externalId: string): Promise<void> {
  const response = await fetch(`${env.BLINKIT_BASE_URL}/v1/purchase-orders/${externalId}/cancel`, {
    method: 'POST',
    headers: jsonHeaders(env.BLINKIT_API_TOKEN),
  });
  if (!response.ok) throw new Error(`Simulator cancel failed (${response.status}): ${await response.text()}`);
}

export async function injectFault(input: {
  target: 'blinkit' | 'oms';
  operation: string;
  fault: string;
  times?: number;
  retryAfterSeconds?: number;
}): Promise<void> {
  const response = await fetch(`${simulatorOrigin()}/sim/admin/faults`, {
    method: 'POST',
    headers: { ...jsonHeaders(''), 'x-demo-admin-token': env.DEMO_ADMIN_TOKEN },
    body: JSON.stringify({
      target: input.target,
      operation: input.operation,
      fault: input.fault,
      times: input.times ?? 1,
      retryAfterSeconds: input.retryAfterSeconds ?? 1,
    }),
  });
  if (!response.ok) throw new Error(`Fault injection failed (${response.status}): ${await response.text()}`);
}

export async function patchSimOrder(
  omsOrderId: string,
  body: { quantity?: number; unitPricePaise?: number; warehouseId?: string },
): Promise<void> {
  const response = await fetch(`${simulatorOrigin()}/sim/admin/orders/${omsOrderId}`, {
    method: 'PATCH',
    headers: { ...jsonHeaders(''), 'x-demo-admin-token': env.DEMO_ADMIN_TOKEN },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`OMS patch failed (${response.status}): ${await response.text()}`);
}

export async function deleteSimOrder(externalReference: string): Promise<void> {
  const response = await fetch(`${simulatorOrigin()}/sim/admin/orders`, {
    method: 'DELETE',
    headers: { ...jsonHeaders(''), 'x-demo-admin-token': env.DEMO_ADMIN_TOKEN },
    body: JSON.stringify({ externalReference }),
  });
  if (!response.ok) throw new Error(`OMS delete failed (${response.status}): ${await response.text()}`);
}

function simulatorOrigin(): string {
  return new URL(env.BLINKIT_BASE_URL).origin;
}

function jsonHeaders(token: string): Record<string, string> {
  return {
    accept: 'application/json',
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

function openWorkerRedis(target: IORedis[]): IORedis {
  const connection = createRedis();
  target.push(connection);
  return connection;
}

function workerOptions(connection: IORedis) {
  return {
    connection,
    prefix: 'pobridge',
    concurrency: 2,
    settings: { backoffStrategy: jitteredBackoff },
  };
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

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

function listen(app: Express, port: number): Promise<Server> {
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function waitFor(url: string): Promise<void> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The simulator is still opening its port.
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}
