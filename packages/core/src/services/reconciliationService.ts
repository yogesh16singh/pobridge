import { randomUUID } from 'node:crypto';
import type { MarketplaceAdapter, OmsAdapter, OmsOrder, NormalizedPurchaseOrder } from '@pobridge/contracts';
import { metrics } from '@pobridge/observability';
import { prisma } from '@pobridge/database';
import { PartialScanError } from '../domain/errors';
import { belongsToBrand, externalReferenceFor } from '../domain/references';
import { enqueueRevision, toJson, transitionPurchaseOrder, writeAudit } from '../repositories/common';
import type { DiscoveryService } from './discoveryService';

type Connection = { id: string; brandId: string; baseUrl: string; credentialToken: string; provider: string };

export class ReconciliationService {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly marketplaceFor: (integration: Connection) => MarketplaceAdapter,
    private readonly omsFor: (integration: Connection) => OmsAdapter,
  ) {}

  async run(integrationId: string, correlationId: string = randomUUID()): Promise<string> {
    const integration = await prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration || integration.provider !== 'BLINKIT') {
      throw new Error('Reconciliation requires the simulated Blinkit integration');
    }
    const omsIntegration = await prisma.integration.findFirst({
      where: { brandId: integration.brandId, kind: 'OMS', provider: 'MOCK_OMS' },
    });
    if (!omsIntegration) throw new Error('Brand has no OMS integration');
    const run = await prisma.reconciliationRun.create({
      data: { brandId: integration.brandId, integrationId, correlationId },
    });
    try {
      const purchaseOrders = await this.listAllMarketplace(this.marketplaceFor(integration));
      const omsOrders = await this.listAllOms(this.omsFor(omsIntegration));
      const repairs = await this.compare(run.id, integration, purchaseOrders, omsOrders, correlationId);
      await prisma.reconciliationRun.update({
        where: { id: run.id },
        data: {
          status: 'COMPLETE',
          finishedAt: new Date(),
          posScanned: purchaseOrders.length,
          omsScanned: omsOrders.length,
          issueCount: repairs.issues,
          repairsEnqueued: repairs.repairs,
        },
      });
      return run.id;
    } catch (error) {
      const incomplete = error instanceof PartialScanError;
      await prisma.reconciliationRun.update({
        where: { id: run.id },
        data: {
          status: incomplete ? 'INCOMPLETE' : 'FAILED',
          finishedAt: new Date(),
          error: error instanceof Error ? error.message : 'Reconciliation failed',
        },
      });
      if (incomplete) return run.id;
      throw error;
    }
  }

  private async listAllMarketplace(adapter: MarketplaceAdapter): Promise<NormalizedPurchaseOrder[]> {
    const items: NormalizedPurchaseOrder[] = [];
    let cursor: string | null = null;
    do {
      let page;
      try {
        page = await adapter.listPurchaseOrders({ updatedSince: new Date(0), cursor, limit: 50 });
      } catch (error) {
        throw new PartialScanError(error instanceof Error ? error.message : 'Marketplace scan failed');
      }
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  private async listAllOms(adapter: OmsAdapter): Promise<OmsOrder[]> {
    const items: OmsOrder[] = [];
    let cursor: string | null = null;
    do {
      let page;
      try {
        page = await adapter.listOrders({ cursor, limit: 50 });
      } catch (error) {
        throw new PartialScanError(error instanceof Error ? error.message : 'OMS scan failed');
      }
      items.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return items;
  }

  private async compare(
    runId: string,
    integration: Connection,
    purchaseOrders: NormalizedPurchaseOrder[],
    omsOrders: OmsOrder[],
    correlationId: string,
  ): Promise<{ issues: number; repairs: number }> {
    const modeRows = await prisma.integration.findMany({
      where: { brandId: integration.brandId, OR: [{ id: integration.id }, { kind: 'OMS' }] },
    });
    const writesAllowed = modeRows.every((row) => row.mode === 'ACTIVE');
    const seen = new Set<string>();
    let repairs = 0;
    const issues: Array<{
      purchaseOrderId: string | null;
      type: string;
      severity: 'HIGH' | 'MEDIUM' | 'CRITICAL';
      expected: unknown;
      actual: unknown;
      suggestedResolution: string;
      repair: boolean;
    }> = [];

    for (const remote of purchaseOrders) {
      const reference = externalReferenceFor(integration.brandId, remote.externalId);
      seen.add(reference);
      let local = await prisma.purchaseOrder.findUnique({
        where: { integrationId_externalPoId: { integrationId: integration.id, externalPoId: remote.externalId } },
        include: { omsLink: true, currentRevision: { include: { items: true } } },
      });
      if (!local) {
        await this.discovery.ingestNormalized(integration, remote, correlationId);
        local = await prisma.purchaseOrder.findUnique({
          where: { integrationId_externalPoId: { integrationId: integration.id, externalPoId: remote.externalId } },
          include: { omsLink: true, currentRevision: { include: { items: true } } },
        });
      }
      const matches = omsOrders.filter((order) => order.externalReference === reference);
      if (remote.marketplaceStatus === 'CANCELLED') {
        if (matches.some((order) => order.status !== 'CANCELLED')) {
          issues.push({
            purchaseOrderId: local?.id ?? null,
            type: 'CANCELLED_STILL_ACTIVE',
            severity: 'HIGH',
            expected: 'CANCELLED',
            actual: matches.map((order) => ({ id: order.id, status: order.status })),
            suggestedResolution: 'Approve the cancellation so the standard sync pipeline can cancel the OMS order.',
            repair: false,
          });
        }
        continue;
      }
      if (matches.length === 0) {
        if (
          local &&
          (local.omsLink !== null ||
            ['SYNCED', 'RECONCILED', 'READY_TO_SYNC', 'RETRY_PENDING', 'UNKNOWN_OUTCOME'].includes(local.status))
        ) {
          issues.push({
            purchaseOrderId: local.id,
            type: 'MISSING_OMS_ORDER',
            severity: 'HIGH',
            expected: { externalReference: reference, sourceRevision: remote.sourceRevision },
            actual: null,
            suggestedResolution: 'Re-enter validation and synchronization. The repair does not bypass approval.',
            repair: writesAllowed && !['SYNCING', 'NEEDS_APPROVAL', 'MANUAL_REVIEW', 'REJECTED'].includes(local.status),
          });
        }
        continue;
      }
      if (matches.length > 1) {
        issues.push({
          purchaseOrderId: local?.id ?? null,
          type: 'DUPLICATE_OMS_ORDER',
          severity: 'CRITICAL',
          expected: 1,
          actual: matches.map((order) => order.id),
          suggestedResolution: 'Review the duplicate OMS orders before any further write.',
          repair: false,
        });
        continue;
      }
      const actual = matches[0];
      if (!actual || !local?.currentRevision) continue;
      const mappings = await prisma.skuMapping.findMany({
        where: { brandId: integration.brandId, status: 'APPROVED' },
      });
      const skuOf = new Map(mappings.map((mapping) => [mapping.marketplaceSku, mapping.omsSku]));
      const warehouse = await prisma.warehouseMapping.findFirst({
        where: { brandId: integration.brandId, marketplaceWarehouseId: remote.warehouseExternalId },
      });
      const expectedItems = local.currentRevision.items.map((item) => ({
        sku: skuOf.get(item.marketplaceSku) ?? item.marketplaceSku,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
      }));
      const actualItems = actual.items.map((item) => ({
        sku: item.sku,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
      }));
      if (warehouse && actual.warehouseId !== warehouse.omsWarehouseId) {
        issues.push({
          purchaseOrderId: local.id,
          type: 'WAREHOUSE_MISMATCH',
          severity: 'HIGH',
          expected: warehouse.omsWarehouseId,
          actual: actual.warehouseId,
          suggestedResolution: 'Amend the OMS order through the approval pipeline.',
          repair: false,
        });
      }
      const expectedSkus = expectedItems.map((item) => item.sku).sort().join(',');
      const actualSkus = actualItems.map((item) => item.sku).sort().join(',');
      if (expectedSkus !== actualSkus) {
        issues.push({
          purchaseOrderId: local.id,
          type: 'SKU_MISMATCH',
          severity: 'HIGH',
          expected: expectedItems,
          actual: actualItems,
          suggestedResolution: 'Compare the approved SKU mapping with the OMS lines.',
          repair: false,
        });
      }
      const actualBySku = new Map<string, { quantity: number; unitPricePaise: number }>();
      for (const item of actualItems) {
        const previous = actualBySku.get(item.sku);
        actualBySku.set(item.sku, {
          quantity: (previous?.quantity ?? 0) + item.quantity,
          unitPricePaise: item.unitPricePaise,
        });
      }
      const quantityDiffers = expectedItems.some((item) => actualBySku.get(item.sku)?.quantity !== item.quantity);
      if (quantityDiffers) {
        issues.push({
          purchaseOrderId: local.id,
          type: 'QUANTITY_MISMATCH',
          severity: 'HIGH',
          expected: expectedItems,
          actual: actualItems,
          suggestedResolution: 'Review the source revision and amend the OMS order after approval.',
          repair: false,
        });
      }
      const priceDiffers =
        expectedItems.some((item) => {
          const found = actualBySku.get(item.sku);
          return found !== undefined && found.unitPricePaise !== item.unitPricePaise;
        }) ||
        actual.grandTotalPaise !== remote.grandTotalPaise;
      if (priceDiffers) {
        issues.push({
          purchaseOrderId: local.id,
          type: 'PRICE_MISMATCH',
          severity: 'HIGH',
          expected: { items: expectedItems, grandTotalPaise: remote.grandTotalPaise },
          actual: { items: actualItems, grandTotalPaise: actual.grandTotalPaise },
          suggestedResolution: 'Do not change the price automatically. Confirm the source revision with an approver.',
          repair: false,
        });
      }
      if (actual.sourceRevision < remote.sourceRevision) {
        issues.push({
          purchaseOrderId: local.id,
          type: 'STALE_REVISION',
          severity: 'MEDIUM',
          expected: remote.sourceRevision,
          actual: actual.sourceRevision,
          suggestedResolution: 'Validate and synchronize the newer marketplace revision.',
          repair: false,
        });
      }
      if (
        local.status === 'SYNCED' &&
        issues.filter((issue) => issue.purchaseOrderId === local.id).length === 0
      ) {
        await prisma.$transaction(async (tx) => {
          const fresh = await tx.purchaseOrder.findUnique({ where: { id: local.id } });
          if (!fresh || fresh.status !== 'SYNCED') return;
          await transitionPurchaseOrder(
            tx,
            fresh,
            'RECONCILED',
            { action: 'po.reconciled', correlationId, metadata: { reconciliationRunId: runId } },
            { reconciledAt: new Date() },
          );
        });
      }
    }

    for (const order of omsOrders) {
      if (!belongsToBrand(order.externalReference, integration.brandId)) continue;
      if (seen.has(order.externalReference)) continue;
      issues.push({
        purchaseOrderId: null,
        type: 'UNEXPECTED_OMS_ORDER',
        severity: 'MEDIUM',
        expected: null,
        actual: { id: order.id, externalReference: order.externalReference },
        suggestedResolution: 'Confirm whether this OMS order belongs to a purchase order outside the completed scan.',
        repair: false,
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.reconciliationIssue.updateMany({
        where: { brandId: integration.brandId, status: 'OPEN' },
        data: { status: 'DISMISSED' },
      });
      for (const issue of issues) {
        await tx.reconciliationIssue.create({
          data: {
            runId,
            brandId: integration.brandId,
            purchaseOrderId: issue.purchaseOrderId,
            type: issue.type as never,
            severity: issue.severity,
            expected: toJson(issue.expected),
            actual: toJson(issue.actual),
            suggestedResolution: issue.suggestedResolution,
            evidence: toJson({ correlationId }),
          },
        });
        metrics.reconciliationDiscrepancies.inc({ type: issue.type });
        if (issue.repair && issue.purchaseOrderId) {
          const fresh = await tx.purchaseOrder.findUnique({ where: { id: issue.purchaseOrderId } });
          if (!fresh || fresh.status === 'SYNCING') continue;
          await tx.omsOrderLink.deleteMany({ where: { purchaseOrderId: fresh.id } });
          if (fresh.status !== 'DISCOVERED') {
            await transitionPurchaseOrder(tx, fresh, 'DISCOVERED', {
              action: 'po.repair_requested',
              correlationId,
              metadata: { issue: issue.type },
            }, { validatedRevisionId: null, holdReason: null, lockToken: null, lockedAt: null });
          }
          if (fresh.currentRevisionId) {
            await enqueueRevision(tx, {
              brandId: fresh.brandId,
              purchaseOrderId: fresh.id,
              revisionId: fresh.currentRevisionId,
              correlationId,
            });
            repairs += 1;
          }
          await writeAudit(tx, {
            brandId: fresh.brandId,
            action: 'reconciliation.repair_enqueued',
            entityType: 'PurchaseOrder',
            entityId: fresh.id,
            correlationId,
            metadata: { type: issue.type },
          });
        }
      }
    });
    return { issues: issues.length, repairs };
  }
}
