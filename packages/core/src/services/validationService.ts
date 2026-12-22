import type { JobEnqueuer } from '@pobridge/contracts';
import { QUEUE_NAMES } from '@pobridge/contracts';
import type { PolicyIssue } from '../domain/policies';
import type { PoStatus } from '../domain/stateMachine';
import { prisma, syncOpenExceptions, transitionPurchaseOrder, writeAudit } from '../repositories/common';
import { approvalOperationName, planPurchaseOrder } from './planner';

const TERMINAL_FOR_REVISION: PoStatus[] = ['SYNCING', 'SYNCED', 'RECONCILED', 'CANCELLED', 'UNKNOWN_OUTCOME'];

export class ValidationService {
  constructor(private readonly enqueuer: JobEnqueuer) {}

  async validate(purchaseOrderId: string, revisionId: string, correlationId: string): Promise<void> {
    const plan = await planPurchaseOrder(purchaseOrderId);
    if (!plan || plan.po.currentRevisionId !== revisionId) return;
    const po = plan.po;
    if (po.validatedRevisionId === revisionId && po.status === 'READY_TO_SYNC') {
      await this.enqueueSync(po.id, revisionId, correlationId);
      return;
    }
    if (po.validatedRevisionId === revisionId && TERMINAL_FOR_REVISION.includes(po.status)) return;

    let disposition = plan.disposition;
    const issues: PolicyIssue[] = [...plan.issues];
    if (disposition.kind === 'APPROVAL' && plan.payloadHash) {
      const approval = await prisma.approval.findFirst({
        where: {
          purchaseOrderId: po.id,
          revisionId,
          operation: approvalOperationName(disposition.operation),
          payloadHash: plan.payloadHash,
          status: { in: ['PENDING', 'APPROVED'] },
        },
        orderBy: { requestedAt: 'desc' },
      });
      if (approval?.status === 'APPROVED' && disposition.operation !== 'MAP_SKU') {
        disposition = { kind: 'READY', operation: disposition.operation };
      }
    }
    if (disposition.kind === 'APPROVAL') {
      issues.push({
        type: 'UNSUPPORTED_CHANGE',
        severity: 'MEDIUM',
        message: disposition.reason,
      });
    }
    const target = targetStatus(disposition);

    await prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: po.id } });
      if (!fresh || fresh.currentRevisionId !== revisionId) return;
      if (fresh.status !== 'VALIDATING') {
        await transitionPurchaseOrder(tx, fresh, 'VALIDATING', {
          action: 'po.validation_started',
          correlationId,
        });
      }
      await syncOpenExceptions(tx, {
        brandId: po.brandId,
        purchaseOrderId: po.id,
        revisionId,
        correlationId,
        issues: issues.map((issue) => ({
          type:
            issue.type === 'UNSUPPORTED_CHANGE' && disposition.kind === 'APPROVAL'
              ? 'APPROVAL_REQUIRED'
              : issue.type,
          severity: issue.severity,
          message: issue.message,
          expected: issue.expected,
          actual: issue.actual,
        })),
      });
      if (disposition.kind === 'APPROVAL' && plan.payloadHash) {
        const existing = await tx.approval.findFirst({
          where: {
            purchaseOrderId: po.id,
            revisionId,
            payloadHash: plan.payloadHash,
            operation: approvalOperationName(disposition.operation),
            status: { in: ['PENDING', 'APPROVED'] },
          },
        });
        if (!existing) {
          await tx.approval.create({
            data: {
              brandId: po.brandId,
              purchaseOrderId: po.id,
              revisionId,
              sourceRevision: po.currentRevision?.sourceRevision ?? po.latestSourceRevision,
              operation: approvalOperationName(disposition.operation),
              payloadHash: plan.payloadHash,
              reason: disposition.reason,
            },
          });
          await writeAudit(tx, {
            brandId: po.brandId,
            action: 'approval.requested',
            entityType: 'PurchaseOrder',
            entityId: po.id,
            correlationId,
            metadata: { operation: disposition.operation, payloadHash: plan.payloadHash },
          });
        }
      }
      const current = fresh.status === 'VALIDATING' ? fresh : { ...fresh, status: 'VALIDATING' as const };
      await transitionPurchaseOrder(
        tx,
        current,
        target,
        { action: 'po.validation_completed', correlationId, metadata: { disposition: disposition.kind } },
        { validatedRevisionId: revisionId, holdReason: null },
      );
    });

    if (target === 'READY_TO_SYNC') await this.enqueueSync(po.id, revisionId, correlationId);
  }

  private async enqueueSync(purchaseOrderId: string, revisionId: string, correlationId: string): Promise<void> {
    await this.enqueuer.enqueue(
      QUEUE_NAMES.sync,
      { purchaseOrderId, revisionId, correlationId },
      { jobId: `sync:${purchaseOrderId}:${revisionId}` },
    );
  }
}

function targetStatus(disposition: { kind: string }): PoStatus {
  if (disposition.kind === 'REJECTED') return 'REJECTED';
  if (disposition.kind === 'MANUAL') return 'MANUAL_REVIEW';
  if (disposition.kind === 'APPROVAL') return 'NEEDS_APPROVAL';
  if (disposition.kind === 'CANCEL_LOCAL') return 'CANCELLED';
  return 'READY_TO_SYNC';
}
