import { randomUUID } from 'node:crypto';
import { env } from '@pobridge/config';
import { Prisma } from '@prisma/client';
import type { MarketplaceAdapter, NormalizedPurchaseOrder } from '@pobridge/contracts';
import { AdapterError, sha256Json } from '@pobridge/contracts';
import { metrics } from '@pobridge/observability';
import { PartialScanError } from '../domain/errors';
import { externalReferenceFor } from '../domain/references';
import { assertTransition, type PoStatus } from '../domain/stateMachine';
import {
  enqueueRevision,
  prisma,
  syncOpenExceptions,
  toJson,
  transitionPurchaseOrder,
  writeAudit,
  type Tx,
} from '../repositories/common';

type IntegrationRow = {
  id: string;
  brandId: string;
  baseUrl: string;
  credentialToken: string;
  provider: string;
};

export class DiscoveryService {
  constructor(
    private readonly marketplaceFor: (integration: IntegrationRow) => MarketplaceAdapter,
  ) {}

  async run(integrationId: string, trigger: 'MANUAL' | 'SCHEDULED', correlationId: string = randomUUID()): Promise<string> {
    const integration = await prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration || integration.provider !== 'BLINKIT') {
      throw new Error(`Integration ${integrationId} is not a Blinkit procurement connection`);
    }
    const checkpoint = await prisma.syncCheckpoint.findUnique({ where: { integrationId } });
    const scanStartedAt = new Date();
    const run = await prisma.syncRun.create({
      data: {
        brandId: integration.brandId,
        integrationId,
        trigger,
        correlationId,
        watermarkBefore: checkpoint?.watermark,
      },
    });
    const adapter = this.marketplaceFor(integration);
    let cursor: string | null = null;
    let pagesRead = 0;
    let posSeen = 0;
    let posIngested = 0;
    let duplicates = 0;
    let conflicts = 0;
    let staleIgnored = 0;
    try {
      do {
        let page;
        try {
          page = await adapter.listPurchaseOrders({
            updatedSince: checkpoint?.watermark ?? new Date(0),
            cursor,
            limit: env.DISCOVERY_PAGE_SIZE,
          });
        } catch (error) {
          await this.recordIntegrationFailure(integration.id, error);
          throw new PartialScanError(error instanceof Error ? error.message : 'Marketplace page failed');
        }
        pagesRead += 1;
        for (const purchaseOrder of page.items) {
          posSeen += 1;
          const outcome = await this.ingestRaceSafe(integration, purchaseOrder, correlationId);
          if (outcome === 'ingested') posIngested += 1;
          if (outcome === 'duplicate') duplicates += 1;
          if (outcome === 'conflict') conflicts += 1;
          if (outcome === 'stale') staleIgnored += 1;
        }
        cursor = page.nextCursor;
      } while (cursor);

      const candidate = new Date(scanStartedAt.getTime() - env.DISCOVERY_SKEW_MS);
      const watermark =
        checkpoint && checkpoint.watermark > candidate ? checkpoint.watermark : candidate;
      await prisma.$transaction(async (tx) => {
        await tx.syncCheckpoint.upsert({
          where: { integrationId },
          create: { integrationId, watermark, lastSuccessfulRunId: run.id },
          update: { watermark, lastSuccessfulRunId: run.id },
        });
        await tx.syncRun.update({
          where: { id: run.id },
          data: {
            status: 'SUCCEEDED',
            finishedAt: new Date(),
            watermarkAfter: watermark,
            pagesRead,
            posSeen,
            posIngested,
            duplicates,
            conflicts,
            staleIgnored,
          },
        });
        await tx.integration.update({
          where: { id: integration.id },
          data: { health: 'HEALTHY', lastHealthAt: new Date(), lastSuccessAt: new Date(), lastError: null },
        });
      });
      return run.id;
    } catch (error) {
      const incomplete = error instanceof PartialScanError || error instanceof AdapterError;
      await prisma.syncRun.update({
        where: { id: run.id },
        data: {
          status: incomplete ? 'INCOMPLETE' : 'FAILED',
          finishedAt: new Date(),
          pagesRead,
          posSeen,
          posIngested,
          duplicates,
          conflicts,
          staleIgnored,
          error: error instanceof Error ? error.message : 'Discovery failed',
        },
      });
      throw error;
    }
  }

  private async recordIntegrationFailure(integrationId: string, error: unknown): Promise<void> {
    const auth = error instanceof AdapterError && error.code === 'AUTH';
    await prisma.integration.update({
      where: { id: integrationId },
      data: {
        health: auth ? 'UNAVAILABLE' : 'DEGRADED',
        lastHealthAt: new Date(),
        lastError: error instanceof Error ? error.message : 'Marketplace request failed',
      },
    });
  }

  private async ingestRaceSafe(
    integration: { id: string; brandId: string },
    normalized: NormalizedPurchaseOrder,
    correlationId: string,
  ): Promise<'ingested' | 'duplicate' | 'conflict' | 'stale'> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.ingestNormalized(integration, normalized, correlationId);
      } catch (error) {
        const unique = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (!unique || attempt === 2) throw error;
      }
    }
    return 'duplicate';
  }

  async ingestNormalized(
    integration: { id: string; brandId: string },
    normalized: NormalizedPurchaseOrder,
    correlationId: string,
  ): Promise<'ingested' | 'duplicate' | 'conflict' | 'stale'> {
    const payloadHash = sha256Json(normalized.raw);
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${integration.id}:${normalized.externalId}`}))`;
      const existing = await tx.purchaseOrder.findUnique({
        where: {
          integrationId_externalPoId: {
            integrationId: integration.id,
            externalPoId: normalized.externalId,
          },
        },
      });
      if (existing && normalized.sourceRevision < existing.latestSourceRevision) {
        await writeAudit(tx, {
          brandId: integration.brandId,
          action: 'po.revision_stale_ignored',
          entityType: 'PurchaseOrder',
          entityId: existing.id,
          correlationId,
          metadata: { sourceRevision: normalized.sourceRevision, latest: existing.latestSourceRevision },
        });
        return 'stale';
      }
      if (existing) {
        const revision = await tx.purchaseOrderRevision.findUnique({
          where: {
            purchaseOrderId_sourceRevision: {
              purchaseOrderId: existing.id,
              sourceRevision: normalized.sourceRevision,
            },
          },
        });
        if (revision && revision.payloadHash === payloadHash) {
          if (existing.status === 'DISCOVERED' && existing.currentRevisionId === revision.id) {
            await this.ensureOutbox(tx, integration.brandId, existing.id, revision.id, correlationId);
          }
          return 'duplicate';
        }
        if (revision && revision.payloadHash !== payloadHash) {
          await syncOpenExceptions(tx, {
            brandId: integration.brandId,
            purchaseOrderId: existing.id,
            revisionId: revision.id,
            correlationId,
            issues: [
              {
                type: 'CONFLICTING_REVISION',
                severity: 'CRITICAL',
                message: `Source revision ${normalized.sourceRevision} was delivered again with a different payload.`,
                expected: revision.payloadHash,
                actual: payloadHash,
              },
            ],
          });
          if (assertable(existing.status, 'MANUAL_REVIEW')) {
            await transitionPurchaseOrder(tx, existing, 'MANUAL_REVIEW', {
              action: 'po.revision_conflict',
              correlationId,
              metadata: { sourceRevision: normalized.sourceRevision },
            });
          }
          return 'conflict';
        }
      }

      const header = headerFrom(normalized);
      let purchaseOrderId = existing?.id;
      if (!existing) {
        const created = await tx.purchaseOrder.create({
          data: {
            brandId: integration.brandId,
            integrationId: integration.id,
            externalPoId: normalized.externalId,
            externalReference: externalReferenceFor(integration.brandId, normalized.externalId),
            status: 'DISCOVERED',
            ...header,
            latestSourceRevision: normalized.sourceRevision,
          },
        });
        purchaseOrderId = created.id;
        await writeAudit(tx, {
          brandId: integration.brandId,
          action: 'po.discovered',
          entityType: 'PurchaseOrder',
          entityId: created.id,
          correlationId,
          metadata: { externalPoId: normalized.externalId, sourceRevision: normalized.sourceRevision },
        });
      }
      if (!purchaseOrderId) throw new Error('Purchase order identity was not created');

      const revision = await tx.purchaseOrderRevision.create({
        data: {
          purchaseOrderId,
          sourceRevision: normalized.sourceRevision,
          payloadHash,
          rawPayload: toJson(normalized.raw),
          normalizedPayload: toJson(normalized),
          marketplaceStatus: normalized.marketplaceStatus,
          subtotalPaise: normalized.subtotalPaise,
          taxPaise: normalized.taxPaise,
          grandTotalPaise: normalized.grandTotalPaise,
        },
      });
      await tx.purchaseOrderItem.createMany({
        data: normalized.items.map((item) => ({
          revisionId: revision.id,
          lineNumber: item.lineNumber,
          marketplaceSku: item.marketplaceSku,
          name: item.name,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          lineTotalPaise: item.lineTotalPaise,
        })),
      });

      const blocked = existing && (existing.status === 'SYNCING' || existing.status === 'UNKNOWN_OUTCOME');
      if (!existing) {
        await tx.purchaseOrder.update({
          where: { id: purchaseOrderId },
          data: { currentRevisionId: revision.id },
        });
        await enqueueRevision(tx, {
          brandId: integration.brandId,
          purchaseOrderId,
          revisionId: revision.id,
          correlationId,
        });
      } else if (blocked) {
        await tx.purchaseOrder.update({
          where: { id: purchaseOrderId },
          data: { latestSourceRevision: normalized.sourceRevision, hasPendingRevision: true },
        });
        await writeAudit(tx, {
          brandId: integration.brandId,
          action: 'po.revision_queued',
          entityType: 'PurchaseOrder',
          entityId: purchaseOrderId,
          correlationId,
          metadata: { revisionId: revision.id, sourceRevision: normalized.sourceRevision },
        });
      } else {
        if (existing.currentRevisionId) {
          await tx.purchaseOrderRevision.update({
            where: { id: existing.currentRevisionId },
            data: { supersededAt: new Date() },
          });
        }
        await tx.approval.updateMany({
          where: {
            purchaseOrderId,
            status: { in: ['PENDING', 'APPROVED'] },
            revisionId: { not: revision.id },
          },
          data: { status: 'INVALIDATED' },
        });
        assertTransition(existing.status, 'DISCOVERED');
        await transitionPurchaseOrder(
          tx,
          existing,
          'DISCOVERED',
          {
            action: 'po.revision_received',
            correlationId,
            metadata: { revisionId: revision.id, sourceRevision: normalized.sourceRevision },
          },
          {
            ...header,
            latestSourceRevision: normalized.sourceRevision,
            currentRevisionId: revision.id,
            hasPendingRevision: false,
            holdReason: null,
            validatedRevisionId: null,
          },
        );
        await enqueueRevision(tx, {
          brandId: integration.brandId,
          purchaseOrderId,
          revisionId: revision.id,
          correlationId,
        });
      }
      metrics.posDiscovered.inc();
      return 'ingested';
    });
  }

  private async ensureOutbox(
    tx: Tx,
    brandId: string,
    purchaseOrderId: string,
    revisionId: string,
    correlationId: string,
  ): Promise<void> {
    const pending = await tx.outboxEvent.findMany({
      where: {
        brandId,
        type: 'po.revision_received',
        processedAt: null,
        status: { in: ['PENDING', 'PUBLISHED'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
    const exists = pending.some((event) => {
      const payload = event.payload as { revisionId?: string };
      return payload.revisionId === revisionId;
    });
    if (!exists) {
      await enqueueRevision(tx, { brandId, purchaseOrderId, revisionId, correlationId });
    }
  }
}

function assertable(from: PoStatus, to: PoStatus): boolean {
  try {
    assertTransition(from, to);
    return true;
  } catch {
    return false;
  }
}

function headerFrom(normalized: NormalizedPurchaseOrder) {
  return {
    marketplaceStatus: normalized.marketplaceStatus,
    currency: normalized.currency,
    subtotalPaise: normalized.subtotalPaise,
    taxPaise: normalized.taxPaise,
    grandTotalPaise: normalized.grandTotalPaise,
    warehouseExternalId: normalized.warehouseExternalId,
    orderDate: new Date(normalized.orderDate),
    deliveryDate: normalized.deliveryDate ? new Date(normalized.deliveryDate) : null,
    latestSourceRevision: normalized.sourceRevision,
  };
}
