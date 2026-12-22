import { AsyncLocalStorage } from 'node:async_hooks';
import { env } from '@pobridge/config';
import pino, { type Logger } from 'pino';
import client from 'prom-client';

export type RequestContext = {
  correlationId: string;
  brandId?: string;
  attemptId?: string;
  actorId?: string;
};

export const requestContext = new AsyncLocalStorage<RequestContext>();

export const logger: Logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-demo-admin-token"]',
      'authorization',
      'credentialToken',
      '*.credentialToken',
      'apiKey',
      '*.apiKey',
      'password',
      '*.password',
      'passwordHash',
      '*.passwordHash',
      'token',
      '*.token',
      'JWT_SECRET',
      'OPENAI_API_KEY',
    ],
    censor: '[Redacted]',
  },
  mixin() {
    return requestContext.getStore() ?? {};
  },
});

export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

const posDiscovered = new client.Counter({
  name: 'pobridge_pos_discovered_total',
  help: 'Purchase order revisions ingested from a marketplace',
  registers: [registry],
});

const posSynced = new client.Counter({
  name: 'pobridge_pos_synced_total',
  help: 'Purchase orders synchronized to the OMS',
  registers: [registry],
});

const attemptsFailed = new client.Counter({
  name: 'pobridge_attempts_failed_total',
  help: 'Failed or unknown processing attempts',
  labelNames: ['operation', 'outcome'] as const,
  registers: [registry],
});

const processingDuration = new client.Histogram({
  name: 'pobridge_processing_duration_seconds',
  help: 'Time from discovery to successful OMS sync',
  buckets: [0.5, 1, 2, 5, 10, 30, 60, 120, 300],
  registers: [registry],
});

const queueDepth = new client.Gauge({
  name: 'pobridge_queue_depth',
  help: 'Jobs waiting or delayed in a queue',
  labelNames: ['queue'] as const,
  registers: [registry],
});

const queueOldestAge = new client.Gauge({
  name: 'pobridge_queue_oldest_job_age_seconds',
  help: 'Age of the oldest waiting job',
  labelNames: ['queue'] as const,
  registers: [registry],
});

const reconciliationDiscrepancies = new client.Counter({
  name: 'pobridge_reconciliation_discrepancies_total',
  help: 'Discrepancies detected by reconciliation',
  labelNames: ['type'] as const,
  registers: [registry],
});

const externalLatency = new client.Histogram({
  name: 'pobridge_external_request_duration_seconds',
  help: 'External adapter HTTP latency',
  labelNames: ['system', 'operation'] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});

const externalFailures = new client.Counter({
  name: 'pobridge_external_request_failures_total',
  help: 'External adapter HTTP failures',
  labelNames: ['system', 'operation', 'code'] as const,
  registers: [registry],
});

export const metrics = {
  posDiscovered,
  posSynced,
  attemptsFailed,
  processingDuration,
  queueDepth,
  queueOldestAge,
  reconciliationDiscrepancies,
  externalLatency,
  externalFailures,
};

export async function renderMetrics(): Promise<string> {
  return registry.metrics();
}
