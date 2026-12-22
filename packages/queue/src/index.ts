import { env } from '@pobridge/config';
import { QUEUE_NAMES, type JobEnqueuer, type QueueName } from '@pobridge/contracts';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

export { QUEUE_NAMES };
export type { QueueName };

export function createRedis() {
  return new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
}

export function createQueues(connection: IORedis) {
  const options = { connection, prefix: 'pobridge' };
  return {
    [QUEUE_NAMES.discovery]: new Queue(QUEUE_NAMES.discovery, options),
    [QUEUE_NAMES.validation]: new Queue(QUEUE_NAMES.validation, options),
    [QUEUE_NAMES.sync]: new Queue(QUEUE_NAMES.sync, options),
    [QUEUE_NAMES.reconciliation]: new Queue(QUEUE_NAMES.reconciliation, options),
    [QUEUE_NAMES.outbox]: new Queue(QUEUE_NAMES.outbox, options),
    [QUEUE_NAMES.deadLetter]: new Queue(QUEUE_NAMES.deadLetter, options),
  };
}

export type AppQueues = ReturnType<typeof createQueues>;

const ATTEMPTS: Record<QueueName, number> = {
  [QUEUE_NAMES.discovery]: 5,
  [QUEUE_NAMES.validation]: 5,
  [QUEUE_NAMES.sync]: 5,
  [QUEUE_NAMES.reconciliation]: 3,
  [QUEUE_NAMES.outbox]: 1,
  [QUEUE_NAMES.deadLetter]: 1,
};

export function createEnqueuer(queues: AppQueues): JobEnqueuer {
  return {
    async enqueue(queue, data, opts) {
      const target = queues[queue];
      if (opts?.jobId) {
        const existing = await target.getJob(opts.jobId);
        if (existing) {
          const state = await existing.getState();
          if (state === 'completed' || state === 'failed' || state === 'unknown') await existing.remove();
          else return;
        }
      }
      const options = {
        jobId: opts?.jobId,
        delay: opts?.delayMs,
        attempts: ATTEMPTS[queue],
        backoff: { type: 'custom' as const },
        removeOnComplete: { age: 24 * 60 * 60, count: 1000 },
        removeOnFail: { age: 7 * 24 * 60 * 60, count: 1000 },
      };
      try {
        await target.add(queue, data, options);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (!opts?.jobId || !message.toLowerCase().includes('already exists')) throw error;
        const existing = await target.getJob(opts.jobId);
        if (!existing) throw error;
        const state = await existing.getState();
        if (state !== 'completed' && state !== 'failed' && state !== 'unknown') return;
        await existing.remove();
        await target.add(queue, data, options);
      }
    },
  };
}

export function jitteredBackoff(attemptsMade: number): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attemptsMade - 1));
  const jitter = Math.floor(Math.random() * base * 0.3);
  return base + jitter;
}
