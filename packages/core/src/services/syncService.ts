import { randomUUID } from 'node:crypto';
import { env } from '@pobridge/config';
import { AdapterError, type OmsAdapter, type OmsOrder } from '@pobridge/contracts';
import { metrics, logger } from '@pobridge/observability';
import { prisma } from '@pobridge/database';
import { SimulatedProcessKill } from '../domain/errors';
import { idempotencyKeyFor } from '../domain/references';
import { ordersMatch, type SyncOperation } from '../domain/policies';
import type { PoStatus } from '../domain/stateMachine';
import { enqueueRevision, syncOpenExceptions, toJson, transitionPurchaseOrder } from '../repositories/common';
import { approvalOperationName, planPurchaseOrder, type PurchasePlan } from './planner';

type OmsConnection = { baseUrl: string; credentialToken: string; provider: string };

const CLAIMABLE: PoStatus[] = ['READY_TO_SYNC', 'RETRY_PENDING', 'UNKNOWN_OUTCOME'];

export class SyncService {
  constructor(private readonly omsFor: (integration: OmsConnection) => OmsAdapter) {}

  async execute(
    purchaseOrderId: string,
    revisionId: string,
    correlationId: string,
  ): Promise<void> {
    const plan = await planPurchaseOrder(purchaseOrderId);
    if (!plan || plan.po.currentRevisionId !== revisionId || !plan.po.currentRevision) return;
    const mode = await this.currentMode(plan.po.brandId, plan.po.integrationId);
    if (mode === 'PAUSED') {
      await this.hold(plan, 'PAUSED', 'RETRY_PENDING', correlationId, 'Integration is paused. The remote write was not sent.');
      return;
    }
    if (mode === 'SHADOW') {
      await this.hold(
        plan,
        'SHADOW_MODE',
        plan.po.status,
        correlationId,
        'Shadow mode recorded the OMS payload without sending it.',
      );
      return;
    }

    const operation = await this.operationFor(plan);
    if (!operation || !plan.payloadHash) {
      await this.deferToValidation(plan, correlationId);
      return;
    }
    const key = idempotencyKeyFor(operation, plan.po.id, plan.po.currentRevision.sourceRevision);
    const latestAttempt = await prisma.processingAttempt.findFirst({
      where: { idempotencyKey: key },
      orderBy: { attemptNumber: 'desc' },
    });
    if (latestAttempt?.status === 'SUCCEEDED') {
      await this.ensureLinked(plan, operation, correlationId);
      const fresh = await prisma.purchaseOrder.findUnique({
        where: { id: plan.po.id },
        include: { omsLink: true },
      });
      const settled =
        fresh?.status === 'SYNCED' || fresh?.status === 'RECONCILED' || fresh?.status === 'CANCELLED';
      if (settled || fresh?.omsLink) return;
    }
    if (latestAttempt && (latestAttempt.status === 'IN_FLIGHT' || latestAttempt.status === 'UNKNOWN_OUTCOME')) {
      await this.recover(plan, latestAttempt.id, operation, correlationId);
      return;
    }

    const token = randomUUID();
    const staleBefore = new Date(Date.now() - 60_000);
    const claimed = await prisma.purchaseOrder.updateMany({
      where: {
        id: plan.po.id,
        currentRevisionId: revisionId,
        OR: [
          { status: { in: CLAIMABLE } },
          { status: 'SYNCING', lockedAt: { lt: staleBefore } },
        ],
      },
      data: { status: 'SYNCING', lockToken: token, lockedAt: new Date(), holdReason: null },
    });
    if (claimed.count !== 1) return;

    const modeAfterClaim = await this.currentMode(plan.po.brandId, plan.po.integrationId);
    if (modeAfterClaim !== 'ACTIVE') {
      await prisma.purchaseOrder.updateMany({
        where: { id: plan.po.id, lockToken: token },
        data: {
          status: modeAfterClaim === 'PAUSED' ? 'RETRY_PENDING' : 'READY_TO_SYNC',
          holdReason: modeAfterClaim === 'PAUSED' ? 'PAUSED' : 'SHADOW_MODE',
          lockToken: null,
          lockedAt: null,
        },
      });
      await prisma.auditEvent.create({
        data: {
          brandId: plan.po.brandId,
          actorType: 'SYSTEM',
          action: 'po.sync_aborted',
          entityType: 'PurchaseOrder',
          entityId: plan.po.id,
          correlationId,
          metadata: toJson({ mode: modeAfterClaim }),
        },
      });
      return;
    }

    const approvalOk = await this.approvalStillValid(plan, operation);
    if (!approvalOk) {
      await prisma.purchaseOrder.updateMany({
        where: { id: plan.po.id, lockToken: token },
        data: { status: 'NEEDS_APPROVAL', lockToken: null, lockedAt: null },
      });
      return;
    }

    const attemptNumber = (latestAttempt?.attemptNumber ?? 0) + 1;
    const requestPayload = operation === 'CANCEL' ? { operation, externalReference: plan.po.externalReference, sourceRevision: plan.po.currentRevision.sourceRevision } : plan.write;
    const attempt = await prisma.processingAttempt.create({
      data: {
        brandId: plan.po.brandId,
        purchaseOrderId: plan.po.id,
        revisionId,
        operation,
        idempotencyKey: key,
        attemptNumber,
        status: 'IN_FLIGHT',
        requestPayload: toJson(requestPayload),
        correlationId,
      },
    });

    const omsIntegration = await prisma.integration.findFirst({
      where: { brandId: plan.po.brandId, kind: 'OMS', provider: 'MOCK_OMS' },
    });
    if (!omsIntegration) throw new Error(`Brand ${plan.po.brandId} has no OMS integration`);
    const oms = this.omsFor(omsIntegration);

    let remote: OmsOrder;
    try {
      remote = await this.dispatch(oms, operation, plan, key);
    } catch (error) {
      if (error instanceof SimulatedProcessKill) throw error;
      const retry = await this.handleRemoteError(plan, attempt.id, error, correlationId);
      if (retry) throw error;
      return;
    }
    if (env.ENABLE_TEST_HOOKS && process.env.POBRIDGE_CRASH_AFTER_REMOTE === '1') {
      throw new SimulatedProcessKill('Simulated worker kill after the remote OMS call returned');
    }
    await this.finalize(plan, attempt.id, operation, remote, correlationId);
  }

  async recoverStaleAttempts(minAgeMs = 15_000): Promise<number> {
    const cutoff = new Date(Date.now() - minAgeMs);
    const attempts = await prisma.processingAttempt.findMany({
      where: { status: { in: ['IN_FLIGHT', 'UNKNOWN_OUTCOME'] }, startedAt: { lt: cutoff } },
      orderBy: { startedAt: 'asc' },
      take: 50,
    });
    let recovered = 0;
    for (const attempt of attempts) {
      const plan = await planPurchaseOrder(attempt.purchaseOrderId);
      if (!plan) continue;
      await this.recover(plan, attempt.id, attempt.operation as SyncOperation, attempt.correlationId);
      recovered += 1;
    }
    return recovered;
  }

  async markExhausted(purchaseOrderId: string, correlationId: string, error: unknown): Promise<void> {
    const po = await prisma.purchaseOrder.findUnique({ where: { id: purchaseOrderId } });
    if (!po) return;
    await prisma.$transaction(async (tx) => {
      if (po.status === 'SYNCING' || po.status === 'RETRY_PENDING' || po.status === 'UNKNOWN_OUTCOME') {
        await transitionPurchaseOrder(
          tx,
          po,
          'MANUAL_REVIEW',
          { action: 'po.retries_exhausted', correlationId, metadata: { error: messageOf(error) } },
          { lockToken: null, lockedAt: null, holdReason: 'RETRIES_EXHAUSTED' },
        );
      }
      await syncOpenExceptions(tx, {
        brandId: po.brandId,
        purchaseOrderId: po.id,
        revisionId: po.currentRevisionId,
        correlationId,
        issues: [
          {
            type: 'SYNC_FAILED',
            severity: 'CRITICAL',
            message: `Synchronization stopped after the retry budget was exhausted. ${messageOf(error)}`,
          },
        ],
      });
    });
    metrics.attemptsFailed.inc({ operation: 'sync', outcome: 'exhausted' });
  }

  private async dispatch(
    oms: OmsAdapter,
    operation: SyncOperation,
    plan: PurchasePlan,
    key: string,
  ): Promise<OmsOrder> {
    if (operation === 'CANCEL') {
      if (!plan.po.omsLink) throw new AdapterError('Cannot cancel an order that has no OMS link', 'CONFLICT', 409);
      return oms.cancelOrder(plan.po.omsLink.omsOrderId, key);
    }
    if (!plan.write) throw new AdapterError('OMS payload is incomplete', 'INVALID_RESPONSE');
    if (operation === 'AMEND') {
      if (!plan.po.omsLink) throw new AdapterError('Cannot amend an order that has no OMS link', 'CONFLICT', 409);
      return oms.amendOrder(plan.po.omsLink.omsOrderId, plan.write, key);
    }
    return oms.createOrder(plan.write, key);
  }

  private async handleRemoteError(
    plan: PurchasePlan,
    attemptId: string,
    error: unknown,
    correlationId: string,
  ): Promise<boolean> {
    const adapterError = error instanceof AdapterError ? error : null;
    const code = adapterError?.code ?? 'HTTP';
    if (code === 'TIMEOUT') {
      await prisma.processingAttempt.update({
        where: { id: attemptId },
        data: { status: 'UNKNOWN_OUTCOME', error: 'Remote call timed out before the response was read' },
      });
      await prisma.purchaseOrder.updateMany({
        where: { id: plan.po.id, status: 'SYNCING' },
        data: { status: 'UNKNOWN_OUTCOME', lockToken: null, lockedAt: null },
      });
      metrics.attemptsFailed.inc({ operation: 'sync', outcome: 'unknown' });
      const recovered = await this.recover(plan, attemptId, (await this.operationFor(plan)) ?? 'CREATE', correlationId);
      return recovered === 'retry';
    }
    const outcome = code === 'RATE_LIMIT' ? 'RETRY_PENDING' : code === 'AUTH' || code === 'CONFLICT' ? 'MANUAL_REVIEW' : 'RETRY_PENDING';
    await prisma.processingAttempt.update({
      where: { id: attemptId },
      data: { status: 'FAILED', finishedAt: new Date(), error: messageOf(error) },
    });
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: plan.po.id } });
      if (!fresh) return;
      await transitionPurchaseOrder(
        tx,
        { ...fresh, status: fresh.status === 'SYNCING' ? 'SYNCING' : fresh.status },
        outcome,
        { action: 'po.sync_failed', correlationId, metadata: { code, error: messageOf(error) } },
        { lockToken: null, lockedAt: null, holdReason: code },
      );
      await syncOpenExceptions(tx, {
        brandId: plan.po.brandId,
        purchaseOrderId: plan.po.id,
        revisionId: plan.po.currentRevisionId,
        correlationId,
        issues: [
          {
            type: code === 'AUTH' ? 'AUTH_EXPIRED' : code === 'RATE_LIMIT' ? 'RATE_LIMITED' : code === 'CONFLICT' ? 'PAYLOAD_MISMATCH' : 'SYNC_FAILED',
            severity: code === 'RATE_LIMIT' ? 'MEDIUM' : 'HIGH',
            message: messageOf(error),
          },
        ],
      });
    });
    await prisma.integration.updateMany({
      where: { brandId: plan.po.brandId, kind: 'OMS', provider: 'MOCK_OMS' },
      data: {
        health: code === 'AUTH' ? 'UNAVAILABLE' : 'DEGRADED',
        lastHealthAt: new Date(),
        lastError: messageOf(error),
      },
    });
    if (code === 'AUTH') {
      await prisma.integration.update({
        where: { id: plan.po.integrationId },
        data: { health: 'UNAVAILABLE', lastHealthAt: new Date(), lastError: messageOf(error) },
      });
    }
    metrics.attemptsFailed.inc({ operation: 'sync', outcome: code.toLowerCase() });
    logger.warn({ purchaseOrderId: plan.po.id, code }, 'OMS synchronization attempt failed');
    return code === 'RATE_LIMIT' || code === 'HTTP' || code === 'NETWORK' || code === 'INVALID_RESPONSE';
  }

  private async recover(
    plan: PurchasePlan,
    attemptId: string,
    operation: SyncOperation,
    correlationId: string,
  ): Promise<'linked' | 'retry' | 'review'> {
    const omsIntegration = await prisma.integration.findFirst({
      where: { brandId: plan.po.brandId, kind: 'OMS', provider: 'MOCK_OMS' },
    });
    if (!omsIntegration) return 'review';
    const oms = this.omsFor(omsIntegration);
    let found: OmsOrder | null = null;
    try {
      found = await oms.findByExternalReference(plan.po.externalReference);
    } catch (error) {
      await prisma.processingAttempt.update({
        where: { id: attemptId },
        data: { status: 'UNKNOWN_OUTCOME', error: messageOf(error) },
      });
      return 'review';
    }
    const lookupKey = idempotencyKeyFor(
      'LOOKUP',
      plan.po.id,
      plan.po.currentRevision?.sourceRevision ?? plan.po.latestSourceRevision,
    );
    const previousLookups = await prisma.processingAttempt.count({ where: { idempotencyKey: lookupKey } });
    const revisionId = plan.po.currentRevision?.id ?? plan.po.currentRevisionId;
    if (revisionId) {
      await prisma.processingAttempt.create({
        data: {
          brandId: plan.po.brandId,
          purchaseOrderId: plan.po.id,
          revisionId,
          operation: 'LOOKUP',
          idempotencyKey: lookupKey,
          attemptNumber: previousLookups + 1,
          status: 'SUCCEEDED',
          requestPayload: toJson({ externalReference: plan.po.externalReference }),
          responsePayload: toJson(found),
          correlationId,
          finishedAt: new Date(),
        },
      });
    }

    if (!found) {
      await prisma.processingAttempt.update({
        where: { id: attemptId },
        data: { status: 'FAILED', finishedAt: new Date(), error: 'Timeout or crash resolved: OMS has no order for this reference' },
      });
      const fresh = await prisma.purchaseOrder.findUnique({ where: { id: plan.po.id } });
      if (fresh && fresh.status !== 'RETRY_PENDING') {
        await prisma.purchaseOrder.updateMany({
          where: { id: fresh.id, status: { in: ['UNKNOWN_OUTCOME', 'SYNCING'] } },
          data: { status: 'RETRY_PENDING', lockToken: null, lockedAt: null },
        });
      }
      return 'retry';
    }

    const expected = plan.write;
    const matched =
      operation === 'CANCEL'
        ? found.status === 'CANCELLED'
        : expected
          ? ordersMatch(found, expected)
          : false;
    if (!matched) {
      await prisma.processingAttempt.update({
        where: { id: attemptId },
        data: { status: 'UNKNOWN_OUTCOME', finishedAt: new Date(), error: 'OMS order exists but does not match the expected payload', responsePayload: toJson(found) },
      });
      await prisma.$transaction(async (tx) => {
        const fresh = await tx.purchaseOrder.findUnique({ where: { id: plan.po.id } });
        if (!fresh) return;
        if (fresh.status === 'MANUAL_REVIEW') return;
        await transitionPurchaseOrder(tx, fresh, 'MANUAL_REVIEW', {
          action: 'po.unknown_outcome_mismatch',
          correlationId,
        }, { lockToken: null, lockedAt: null });
        await syncOpenExceptions(tx, {
          brandId: plan.po.brandId,
          purchaseOrderId: plan.po.id,
          revisionId: plan.po.currentRevisionId,
          correlationId,
          issues: [
            {
              type: 'PAYLOAD_MISMATCH',
              severity: 'CRITICAL',
              message: 'The OMS order found after an ambiguous write does not match the expected payload.',
              expected: expected ?? { operation },
              actual: found,
            },
          ],
        });
      });
      return 'review';
    }
    await this.finalize(plan, attemptId, operation, found, correlationId);
    return 'linked';
  }

  private async finalize(
    plan: PurchasePlan,
    attemptId: string,
    operation: SyncOperation,
    remote: OmsOrder,
    correlationId: string,
  ): Promise<void> {
    const omsIntegration = await prisma.integration.findFirst({
      where: { brandId: plan.po.brandId, kind: 'OMS', provider: 'MOCK_OMS' },
    });
    await prisma.$transaction(async (tx) => {
      await tx.processingAttempt.update({
        where: { id: attemptId },
        data: { status: 'SUCCEEDED', finishedAt: new Date(), responsePayload: toJson(remote), error: null },
      });
      if (!omsIntegration) throw new Error('OMS integration disappeared before the link was stored');
      await tx.integration.update({
        where: { id: omsIntegration.id },
        data: { health: 'HEALTHY', lastHealthAt: new Date(), lastSuccessAt: new Date(), lastError: null },
      });
      await tx.omsOrderLink.upsert({
        where: { purchaseOrderId: plan.po.id },
        create: {
          brandId: plan.po.brandId,
          purchaseOrderId: plan.po.id,
          integrationId: omsIntegration.id,
          omsOrderId: remote.id,
          externalReference: plan.po.externalReference,
          lastSourceRevision: remote.sourceRevision,
          omsStatus: remote.status,
        },
        update: {
          omsOrderId: remote.id,
          lastSourceRevision: remote.sourceRevision,
          omsStatus: remote.status,
          integrationId: omsIntegration.id,
        },
      });
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: plan.po.id } });
      if (!fresh) return;
      const newer = await tx.purchaseOrderRevision.findFirst({
        where: { purchaseOrderId: plan.po.id, sourceRevision: { gt: remote.sourceRevision } },
        orderBy: { sourceRevision: 'desc' },
      });
      if (newer) {
        await transitionPurchaseOrder(
          tx,
          fresh,
          'DISCOVERED',
          { action: 'po.pending_revision_released', correlationId, metadata: { revisionId: newer.id } },
          {
            currentRevisionId: newer.id,
            hasPendingRevision: false,
            validatedRevisionId: null,
            lockToken: null,
            lockedAt: null,
            marketplaceStatus: newer.marketplaceStatus,
            subtotalPaise: newer.subtotalPaise,
            taxPaise: newer.taxPaise,
            grandTotalPaise: newer.grandTotalPaise,
            latestSourceRevision: newer.sourceRevision,
          },
        );
        await enqueueRevision(tx, {
          brandId: plan.po.brandId,
          purchaseOrderId: plan.po.id,
          revisionId: newer.id,
          correlationId,
        });
        return;
      }
      await transitionPurchaseOrder(
        tx,
        fresh,
        operation === 'CANCEL' ? 'CANCELLED' : 'SYNCED',
        { action: operation === 'CANCEL' ? 'po.cancelled' : 'po.synced', correlationId, metadata: { omsOrderId: remote.id } },
        {
          syncedAt: new Date(),
          lockToken: null,
          lockedAt: null,
          holdReason: null,
        },
      );
    });
    if (operation !== 'CANCEL') {
      metrics.posSynced.inc();
      const started = plan.po.discoveredAt.getTime();
      metrics.processingDuration.observe(Math.max(0, (Date.now() - started) / 1000));
    }
    await prisma.integration.update({
      where: { id: plan.po.integrationId },
      data: { lastSuccessAt: new Date(), health: 'HEALTHY', lastError: null },
    });
  }

  private async ensureLinked(plan: PurchasePlan, operation: SyncOperation, correlationId: string): Promise<void> {
    if (plan.po.status === 'SYNCED' || plan.po.status === 'RECONCILED' || plan.po.status === 'CANCELLED') return;
    const omsIntegration = await prisma.integration.findFirst({
      where: { brandId: plan.po.brandId, kind: 'OMS', provider: 'MOCK_OMS' },
    });
    if (!omsIntegration) return;
    const found = await this.omsFor(omsIntegration).findByExternalReference(plan.po.externalReference);
    if (!found) return;
    const attempt = await prisma.processingAttempt.findFirst({
      where: { purchaseOrderId: plan.po.id, status: 'SUCCEEDED', operation },
      orderBy: { startedAt: 'desc' },
    });
    if (!attempt) return;
    await this.finalize(plan, attempt.id, operation, found, correlationId);
  }

  private async operationFor(plan: PurchasePlan): Promise<SyncOperation | null> {
    if (plan.disposition.kind === 'READY') return plan.disposition.operation;
    if (plan.disposition.kind === 'CANCEL_LOCAL') return null;
    if (plan.disposition.kind !== 'APPROVAL' || plan.disposition.operation === 'MAP_SKU' || !plan.payloadHash) return null;
    const approved = await this.approvalStillValid(plan, plan.disposition.operation);
    return approved ? plan.disposition.operation : null;
  }

  private async approvalStillValid(plan: PurchasePlan, operation: SyncOperation): Promise<boolean> {
    if (plan.disposition.kind === 'READY') return true;
    if (plan.disposition.kind !== 'APPROVAL' || !plan.payloadHash) return false;
    const approval = await prisma.approval.findFirst({
      where: {
        purchaseOrderId: plan.po.id,
        revisionId: plan.po.currentRevisionId ?? undefined,
        operation: approvalOperationName(operation),
        payloadHash: plan.payloadHash,
        status: 'APPROVED',
      },
    });
    return Boolean(approval);
  }

  private async currentMode(brandId: string, marketplaceIntegrationId: string): Promise<'ACTIVE' | 'SHADOW' | 'PAUSED'> {
    const rows = await prisma.integration.findMany({
      where: { brandId, OR: [{ id: marketplaceIntegrationId }, { kind: 'OMS', provider: 'MOCK_OMS' }] },
    });
    if (rows.some((row) => row.mode === 'PAUSED')) return 'PAUSED';
    if (rows.some((row) => row.mode === 'SHADOW')) return 'SHADOW';
    return 'ACTIVE';
  }

  private async hold(
    plan: PurchasePlan,
    reason: string,
    status: PoStatus,
    correlationId: string,
    message: string,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: plan.po.id } });
      if (!fresh) return;
      await transitionPurchaseOrder(
        tx,
        fresh,
        status,
        { action: reason === 'PAUSED' ? 'po.sync_paused' : 'po.shadow_skipped', correlationId, metadata: { message } },
        { holdReason: reason, lockToken: null, lockedAt: null },
      );
    });
  }

  private async deferToValidation(plan: PurchasePlan, correlationId: string): Promise<void> {
    if (!plan.po.currentRevisionId) return;
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.purchaseOrder.findUnique({ where: { id: plan.po.id } });
      if (!fresh || fresh.status === 'DISCOVERED' || fresh.status === 'VALIDATING') return;
      await transitionPurchaseOrder(tx, fresh, 'DISCOVERED', {
        action: 'po.sync_deferred',
        correlationId,
      }, { validatedRevisionId: null, lockToken: null, lockedAt: null });
      await enqueueRevision(tx, {
        brandId: fresh.brandId,
        purchaseOrderId: fresh.id,
        revisionId: plan.po.currentRevisionId as string,
        correlationId,
      });
    });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown synchronization error';
}
