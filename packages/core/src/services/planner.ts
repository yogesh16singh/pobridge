import type { OmsWrite } from '@pobridge/contracts';
import { prisma } from '@pobridge/database';
import {
  buildOmsWrite,
  hashCancellation,
  hashMappingDecision,
  hashOmsWrite,
} from '../domain/omsPayload';
import { assessPurchaseOrder, type Disposition, type PolicyIssue } from '../domain/policies';

export type PurchasePlan = {
  po: NonNullable<Awaited<ReturnType<typeof loadPurchaseOrder>>>;
  issues: PolicyIssue[];
  disposition: Disposition;
  payloadHash: string | null;
  write: OmsWrite | null;
};

async function loadPurchaseOrder(purchaseOrderId: string) {
  return prisma.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: {
      brand: true,
      integration: true,
      omsLink: true,
      currentRevision: { include: { items: { orderBy: { lineNumber: 'asc' } } } },
    },
  });
}

export async function planPurchaseOrder(purchaseOrderId: string): Promise<PurchasePlan | null> {
  const po = await loadPurchaseOrder(purchaseOrderId);
  if (!po?.currentRevision) return null;
  const revision = po.currentRevision;
  const skus = revision.items.map((item) => item.marketplaceSku);
  const [mappings, warehouse, otherLink] = await Promise.all([
    prisma.skuMapping.findMany({ where: { brandId: po.brandId, marketplaceSku: { in: skus } } }),
    prisma.warehouseMapping.findFirst({
      where: { brandId: po.brandId, marketplaceWarehouseId: po.warehouseExternalId },
    }),
    prisma.omsOrderLink.findFirst({
      where: { externalReference: po.externalReference, NOT: { purchaseOrderId: po.id } },
    }),
  ]);
  const mappingBySku = new Map(mappings.map((mapping) => [mapping.marketplaceSku, mapping]));
  const assessment = assessPurchaseOrder({
    currency: po.currency,
    marketplaceStatus: po.marketplaceStatus,
    orderDate: po.orderDate,
    deliveryDate: po.deliveryDate,
    subtotalPaise: po.subtotalPaise,
    taxPaise: po.taxPaise,
    grandTotalPaise: po.grandTotalPaise,
    items: revision.items,
    skuMappings: new Map([...mappingBySku].map(([sku, mapping]) => [sku, { status: mapping.status }])),
    warehouseMapped: Boolean(warehouse),
    hasActiveOmsLink: Boolean(po.omsLink && po.omsLink.omsStatus !== 'CANCELLED'),
    referenceOwnedByOther: Boolean(otherLink),
    approvalThresholdPaise: po.brand.approvalThresholdPaise,
    requireApprovalForAmendment: po.brand.requireApprovalForAmendment,
    requireApprovalForCancellation: po.brand.requireApprovalForCancellation,
    autoSyncEnabled: po.brand.autoSyncEnabled,
  });

  let payloadHash: string | null = null;
  let write: OmsWrite | null = null;
  if (assessment.disposition.kind === 'READY' || assessment.disposition.kind === 'APPROVAL') {
    const operation = assessment.disposition.operation;
    if (operation === 'MAP_SKU') {
      payloadHash = hashMappingDecision({
        sourceRevision: revision.sourceRevision,
        items: revision.items.map((item) => ({
          marketplaceSku: item.marketplaceSku,
          omsProductId: mappingBySku.get(item.marketplaceSku)?.omsProductId ?? null,
          status: mappingBySku.get(item.marketplaceSku)?.status ?? 'MISSING',
        })),
      });
    } else if (operation === 'CANCEL') {
      payloadHash = hashCancellation({
        externalReference: po.externalReference,
        sourceRevision: revision.sourceRevision,
        omsOrderId: po.omsLink?.omsOrderId ?? null,
      });
    } else if (warehouse) {
      write = buildOmsWrite({
        externalReference: po.externalReference,
        warehouseId: warehouse.omsWarehouseId,
        taxPaise: po.taxPaise,
        sourceRevision: revision.sourceRevision,
        items: revision.items.map((item) => ({
          lineNumber: item.lineNumber,
          marketplaceSku: item.marketplaceSku,
          name: item.name,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          omsSku: mappingBySku.get(item.marketplaceSku)?.omsSku,
          productName: mappingBySku.get(item.marketplaceSku)?.productName,
        })),
      });
      payloadHash = hashOmsWrite(write);
    }
  }

  return { po, issues: assessment.issues, disposition: assessment.disposition, payloadHash, write };
}

export function approvalOperationName(operation: 'CREATE' | 'AMEND' | 'CANCEL' | 'MAP_SKU') {
  if (operation === 'CREATE') return 'CREATE_ORDER' as const;
  if (operation === 'AMEND') return 'AMEND_ORDER' as const;
  if (operation === 'CANCEL') return 'CANCEL_ORDER' as const;
  return 'MAP_SKU' as const;
}
