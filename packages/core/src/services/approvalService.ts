import { randomUUID } from 'node:crypto';
import { QUEUE_NAMES, type JobEnqueuer } from '@pobridge/contracts';
import { prisma } from '@pobridge/database';
import { ConflictError, ForbiddenError, NotFoundError } from '../domain/errors';
import { enqueueRevision, transitionPurchaseOrder, writeAudit } from '../repositories/common';
import type { ValidationService } from './validationService';

export type Actor = { userId: string; brandId: string; role: 'OPERATOR' | 'APPROVER' | 'ADMIN' };

export class ApprovalService {
  constructor(
    private readonly validation: ValidationService,
    private readonly enqueuer: JobEnqueuer,
  ) {}

  async decide(actor: Actor, approvalId: string, decision: 'APPROVED' | 'REJECTED'): Promise<void> {
    if (actor.role === 'OPERATOR') throw new ForbiddenError('Operators cannot decide approvals');
    const approval = await prisma.approval.findFirst({
      where: { id: approvalId, brandId: actor.brandId },
      include: { purchaseOrder: true },
    });
    if (!approval) throw new NotFoundError('Approval not found');
    if (approval.status !== 'PENDING') throw new ConflictError('This approval is no longer pending');
    if (approval.purchaseOrder.currentRevisionId !== approval.revisionId) {
      await prisma.approval.update({ where: { id: approval.id }, data: { status: 'INVALIDATED' } });
      throw new ConflictError('The purchase order changed after this approval was requested');
    }
    const correlationId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.approval.update({
        where: { id: approval.id },
        data: { status: decision, decidedAt: new Date(), decidedById: actor.userId },
      });
      if (decision === 'APPROVED' && approval.operation === 'MAP_SKU') {
        const items = await tx.purchaseOrderItem.findMany({ where: { revisionId: approval.revisionId } });
        await tx.skuMapping.updateMany({
          where: {
            brandId: actor.brandId,
            marketplaceSku: { in: items.map((item) => item.marketplaceSku) },
            status: { in: ['AMBIGUOUS', 'PENDING'] },
          },
          data: { status: 'APPROVED' },
        });
      }
      await writeAudit(tx, {
        brandId: actor.brandId,
        actorId: actor.userId,
        action: decision === 'APPROVED' ? 'approval.approved' : 'approval.rejected',
        entityType: 'PurchaseOrder',
        entityId: approval.purchaseOrderId,
        correlationId,
        metadata: { approvalId, operation: approval.operation, payloadHash: approval.payloadHash },
      });
    });
    if (decision === 'APPROVED') {
      await this.validation.validate(approval.purchaseOrderId, approval.revisionId, correlationId);
      return;
    }
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: approval.purchaseOrderId } });
      if (!fresh) return;
      await transitionPurchaseOrder(tx, fresh, 'REJECTED', {
        action: 'po.approval_rejected',
        correlationId,
        actorId: actor.userId,
      });
    });
  }

  async retry(actor: Actor, purchaseOrderId: string): Promise<void> {
    this.requireOperator(actor);
    const po = await prisma.purchaseOrder.findFirst({ where: { id: purchaseOrderId, brandId: actor.brandId } });
    if (!po?.currentRevisionId) throw new NotFoundError('Purchase order not found');
    const correlationId = randomUUID();
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: po.id } });
      if (!fresh?.currentRevisionId) return;
      if (fresh.status !== 'DISCOVERED') {
        await transitionPurchaseOrder(
          tx,
          fresh,
          'DISCOVERED',
          { action: 'po.manual_retry', correlationId, actorId: actor.userId },
          { validatedRevisionId: null, holdReason: null, lockToken: null, lockedAt: null },
        );
      } else {
        await tx.purchaseOrder.update({
          where: { id: fresh.id },
          data: { validatedRevisionId: null, holdReason: null },
        });
      }
      await enqueueRevision(tx, {
        brandId: fresh.brandId,
        purchaseOrderId: fresh.id,
        revisionId: fresh.currentRevisionId,
        correlationId,
      });
    });
  }

  async resolveSku(actor: Actor, exceptionId: string, omsProductId: string, note?: string): Promise<void> {
    this.requireOperator(actor);
    const exception = await prisma.exception.findFirst({
      where: { id: exceptionId, brandId: actor.brandId },
    });
    if (!exception?.purchaseOrderId) throw new NotFoundError('Exception not found');
    const product = await prisma.simProduct.findUnique({ where: { omsProductId } });
    if (!product) throw new NotFoundError('OMS product not found in the demo catalog');
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: exception.purchaseOrderId },
      include: { currentRevision: { include: { items: true } } },
    });
    if (!po) throw new NotFoundError('Purchase order not found');
    const actual = exception.actual;
    const skuFromActual =
      typeof actual === 'string'
        ? actual
        : actual && typeof actual === 'object' && 'marketplaceSku' in actual
          ? String((actual as { marketplaceSku: unknown }).marketplaceSku)
          : undefined;
    const unknownItem = po.currentRevision?.items.find((item) => item.marketplaceSku === skuFromActual);
    const sku = unknownItem?.marketplaceSku ?? skuFromActual ?? po.currentRevision?.items[0]?.marketplaceSku;
    if (!sku) throw new ConflictError('The exception does not identify a SKU');
    const correlationId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.skuMapping.upsert({
        where: { brandId_marketplaceSku: { brandId: actor.brandId, marketplaceSku: sku } },
        create: {
          brandId: actor.brandId,
          marketplaceSku: sku,
          omsProductId: product.omsProductId,
          omsSku: product.sku,
          productName: product.name,
          status: 'APPROVED',
        },
        update: {
          omsProductId: product.omsProductId,
          omsSku: product.sku,
          productName: product.name,
          status: 'APPROVED',
        },
      });
      await tx.exception.update({
        where: { id: exception.id },
        data: { status: 'RESOLVED', resolvedAt: new Date(), operatorNotes: note ?? exception.operatorNotes },
      });
      await writeAudit(tx, {
        brandId: actor.brandId,
        actorId: actor.userId,
        action: 'sku_mapping.approved',
        entityType: 'PurchaseOrder',
        entityId: po.id,
        correlationId,
        metadata: { marketplaceSku: sku, omsProductId },
      });
    });
    await this.retry(actor, po.id);
  }

  async addNote(actor: Actor, exceptionId: string, note: string): Promise<void> {
    this.requireOperator(actor);
    const exception = await prisma.exception.findFirst({ where: { id: exceptionId, brandId: actor.brandId } });
    if (!exception) throw new NotFoundError('Exception not found');
    await prisma.exception.update({ where: { id: exception.id }, data: { operatorNotes: note } });
    await prisma.auditEvent.create({
      data: {
        brandId: actor.brandId,
        actorType: 'USER',
        actorId: actor.userId,
        action: 'exception.note_added',
        entityType: 'Exception',
        entityId: exception.id,
        correlationId: randomUUID(),
        metadata: { note },
      },
    });
  }

  async setMode(actor: Actor, integrationId: string, mode: 'SHADOW' | 'ACTIVE' | 'PAUSED'): Promise<void> {
    this.requireOperator(actor);
    const integration = await prisma.integration.findFirst({ where: { id: integrationId, brandId: actor.brandId } });
    if (!integration) throw new NotFoundError('Integration not found');
    await prisma.integration.update({ where: { id: integration.id }, data: { mode } });
    await prisma.auditEvent.create({
      data: {
        brandId: actor.brandId,
        actorType: 'USER',
        actorId: actor.userId,
        action: 'integration.mode_changed',
        entityType: 'Integration',
        entityId: integration.id,
        correlationId: randomUUID(),
        metadata: { from: integration.mode, to: mode },
      },
    });
    if (mode !== 'ACTIVE') return;
    const waiting = await prisma.purchaseOrder.findMany({
      where: { brandId: actor.brandId, status: { in: ['READY_TO_SYNC', 'RETRY_PENDING'] } },
    });
    for (const po of waiting) {
      if (!po.currentRevisionId) continue;
      await this.enqueuer.enqueue(
        QUEUE_NAMES.sync,
        { purchaseOrderId: po.id, revisionId: po.currentRevisionId, correlationId: randomUUID() },
        { jobId: `sync:${po.id}:${po.currentRevisionId}` },
      );
    }
  }

  async repairMissing(actor: Actor, issueId: string): Promise<void> {
    this.requireOperator(actor);
    const issue = await prisma.reconciliationIssue.findFirst({
      where: { id: issueId, brandId: actor.brandId },
      include: { run: true },
    });
    if (!issue?.purchaseOrderId) throw new NotFoundError('Reconciliation issue not found');
    if (issue.run.status !== 'COMPLETE') throw new ConflictError('Refusing to repair from an incomplete reconciliation scan');
    if (issue.type !== 'MISSING_OMS_ORDER') throw new ConflictError('Only missing OMS orders can be repaired automatically');
    await prisma.omsOrderLink.deleteMany({ where: { purchaseOrderId: issue.purchaseOrderId } });
    await prisma.reconciliationIssue.update({ where: { id: issue.id }, data: { status: 'REPAIRED' } });
    await this.retry(actor, issue.purchaseOrderId);
  }

  private requireOperator(actor: Actor): void {
    if (actor.role === 'APPROVER') throw new ForbiddenError('Approvers cannot perform this operation');
  }
}
