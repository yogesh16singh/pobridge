import { prisma } from '@pobridge/database';
import type { Prisma } from '@prisma/client';
import { assertTransition, type PoStatus } from '../domain/stateMachine';
import { ConflictError } from '../domain/errors';

export type Tx = Prisma.TransactionClient;

export function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function writeAudit(
  tx: Tx,
  input: {
    brandId: string;
    action: string;
    entityType: string;
    entityId: string;
    correlationId: string;
    metadata?: unknown;
    actorId?: string | null;
  },
): Promise<void> {
  await tx.auditEvent.create({
    data: {
      brandId: input.brandId,
      actorType: input.actorId ? 'USER' : 'SYSTEM',
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      correlationId: input.correlationId,
      metadata: toJson(input.metadata ?? {}),
    },
  });
}

export async function transitionPurchaseOrder(
  tx: Tx,
  po: { id: string; status: PoStatus; brandId: string },
  to: PoStatus,
  audit: { action: string; correlationId: string; metadata?: unknown; actorId?: string | null },
  data: Prisma.PurchaseOrderUncheckedUpdateInput = {},
): Promise<void> {
  assertTransition(po.status, to);
  if (po.status !== to) {
    const updated = await tx.purchaseOrder.updateMany({
      where: { id: po.id, status: po.status },
      data: { status: to },
    });
    if (updated.count !== 1) {
      throw new ConflictError(`Purchase order ${po.id} changed before it could move to ${to}`);
    }
  }
  if (Object.keys(data).length > 0) {
    await tx.purchaseOrder.update({ where: { id: po.id }, data });
  }
  await writeAudit(tx, {
    brandId: po.brandId,
    action: audit.action,
    entityType: 'PurchaseOrder',
    entityId: po.id,
    correlationId: audit.correlationId,
    actorId: audit.actorId,
    metadata: { from: po.status, to, ...(asRecord(audit.metadata) ?? {}) },
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export async function syncOpenExceptions(
  tx: Tx,
  input: {
    brandId: string;
    purchaseOrderId: string;
    revisionId: string | null;
    correlationId: string;
    issues: Array<{
      type: string;
      severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      message: string;
      expected?: unknown;
      actual?: unknown;
    }>;
  },
): Promise<void> {
  const open = await tx.exception.findMany({
    where: { purchaseOrderId: input.purchaseOrderId, status: 'OPEN' },
  });
  const nextKeys = new Set(input.issues.map((issue) => `${issue.type}:${issue.message}`));
  for (const row of open) {
    if (nextKeys.has(`${row.type}:${row.message}`)) continue;
    await tx.exception.update({
      where: { id: row.id },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
  }
  for (const issue of input.issues) {
    if (open.some((row) => row.type === issue.type && row.message === issue.message)) continue;
    await tx.exception.create({
      data: {
        brandId: input.brandId,
        purchaseOrderId: input.purchaseOrderId,
        revisionId: input.revisionId,
        type: issue.type as never,
        severity: issue.severity,
        message: issue.message,
        expected: issue.expected === undefined ? undefined : toJson(issue.expected),
        actual: issue.actual === undefined ? undefined : toJson(issue.actual),
      },
    });
    await writeAudit(tx, {
      brandId: input.brandId,
      action: 'exception.opened',
      entityType: 'PurchaseOrder',
      entityId: input.purchaseOrderId,
      correlationId: input.correlationId,
      metadata: { type: issue.type, message: issue.message },
    });
  }
}

export async function enqueueRevision(
  tx: Tx,
  input: { brandId: string; purchaseOrderId: string; revisionId: string; correlationId: string },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      brandId: input.brandId,
      type: 'po.revision_received',
      correlationId: input.correlationId,
      payload: toJson({
        purchaseOrderId: input.purchaseOrderId,
        revisionId: input.revisionId,
      }),
    },
  });
}

export { prisma };
