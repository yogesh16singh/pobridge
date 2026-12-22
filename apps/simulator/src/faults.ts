import { env } from '@pobridge/config';
import { prisma } from '@pobridge/database';
import type { Response } from 'express';

export async function takeFault(target: string, operation: string, cursor: string | null) {
  if (!env.demoFaultsEnabled) return null;
  return prisma.$transaction(async (tx) => {
    const rows = await tx.simFault.findMany({
      where: { target, operation, remaining: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
    const fault = rows.find((row) => row.fault !== 'PARTIAL_PAGINATION' || cursor);
    if (!fault) return null;
    const updated = await tx.simFault.updateMany({
      where: { id: fault.id, remaining: { gt: 0 } },
      data: { remaining: { decrement: 1 } },
    });
    if (updated.count !== 1) return null;
    return fault;
  });
}

export async function applyFault(
  res: Response,
  fault: { fault: string; retryAfterSeconds: number } | null,
): Promise<'continue' | 'after' | 'done'> {
  if (!fault) return 'continue';
  if (fault.fault === 'RATE_LIMIT') {
    res.set('Retry-After', String(fault.retryAfterSeconds));
    res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests' } });
    return 'done';
  }
  if (fault.fault === 'SERVER_ERROR') {
    res.status(500).json({ error: { code: 'server_error', message: 'Simulated server error' } });
    return 'done';
  }
  if (fault.fault === 'UNAVAILABLE') {
    res.status(503).json({ error: { code: 'unavailable', message: 'Simulated unavailable response' } });
    return 'done';
  }
  if (fault.fault === 'EXPIRED_AUTH') {
    res.status(401).json({ error: { code: 'unauthorized', message: 'Simulated expired authentication' } });
    return 'done';
  }
  if (fault.fault === 'INVALID_RESPONSE') {
    res.status(200).json({ unexpected: true });
    return 'done';
  }
  if (fault.fault === 'PARTIAL_PAGINATION') {
    res.status(500).json({ error: { code: 'partial_page', message: 'Simulated partial pagination failure' } });
    return 'done';
  }
  if (fault.fault === 'TIMEOUT_BEFORE_COMMIT') {
    await sleep(env.FAULT_DELAY_MS);
    if (!res.headersSent) {
      res.status(504).json({ error: { code: 'timeout', message: 'Simulated timeout before commit' } });
    }
    return 'done';
  }
  if (fault.fault === 'TIMEOUT_AFTER_COMMIT') return 'after';
  return 'continue';
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
