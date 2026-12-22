import { env } from '@pobridge/config';
import { AdapterError } from '@pobridge/contracts';
import { metrics } from '@pobridge/observability';

export async function adapterFetch(input: {
  system: string;
  operation: string;
  url: string;
  token: string;
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
}): Promise<unknown> {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.HTTP_TIMEOUT_MS);
  try {
    const response = await fetch(input.url, {
      method: input.method ?? 'GET',
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${input.token}`,
        accept: 'application/json',
        ...(input.body ? { 'content-type': 'application/json' } : {}),
        ...(input.idempotencyKey ? { 'idempotency-key': input.idempotencyKey } : {}),
      },
      body: input.body ? JSON.stringify(input.body) : undefined,
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new AdapterError('External response was not valid JSON', 'INVALID_RESPONSE', response.status);
      }
    }
    if (response.status === 401) {
      throw new AdapterError('External authentication was rejected', 'AUTH', 401);
    }
    if (response.status === 409) {
      throw new AdapterError(readMessage(payload) ?? 'Remote conflict', 'CONFLICT', 409);
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after') ?? '2');
      throw new AdapterError('External rate limit', 'RATE_LIMIT', 429, Number.isFinite(retryAfter) ? retryAfter * 1000 : 2000);
    }
    if (response.status >= 500 || response.status === 408 || response.status === 504) {
      throw new AdapterError(readMessage(payload) ?? `External status ${response.status}`, 'HTTP', response.status);
    }
    if (!response.ok) {
      throw new AdapterError(readMessage(payload) ?? `External status ${response.status}`, 'HTTP', response.status);
    }
    metrics.externalLatency.observe({ system: input.system, operation: input.operation }, (performance.now() - started) / 1000);
    return payload;
  } catch (error) {
    metrics.externalFailures.inc({
      system: input.system,
      operation: input.operation,
      code: error instanceof AdapterError ? error.code : 'NETWORK',
    });
    if (error instanceof AdapterError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AdapterError('External request timed out', 'TIMEOUT');
    }
    throw new AdapterError(error instanceof Error ? error.message : 'Network failure', 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

function readMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return null;
  const error = (payload as { error?: { message?: string } }).error;
  return error?.message ?? null;
}
