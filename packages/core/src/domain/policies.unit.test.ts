import { describe, expect, it } from 'vitest';
import { assessPurchaseOrder, ordersMatch } from './policies';

const base = {
  currency: 'INR',
  marketplaceStatus: 'CONFIRMED' as const,
  orderDate: new Date('2026-12-01T00:00:00.000Z'),
  deliveryDate: new Date('2026-12-03T00:00:00.000Z'),
  subtotalPaise: 28_400,
  taxPaise: 1_420,
  grandTotalPaise: 29_820,
  items: [{ marketplaceSku: 'BK-RICE-1', quantity: 2, unitPricePaise: 14_200, lineTotalPaise: 28_400 }],
  skuMappings: new Map([['BK-RICE-1', { status: 'APPROVED' as const }]]),
  warehouseMapped: true,
  hasActiveOmsLink: false,
  referenceOwnedByOther: false,
  approvalThresholdPaise: 5_000_000,
  requireApprovalForAmendment: true,
  requireApprovalForCancellation: true,
  autoSyncEnabled: true,
};

describe('purchase order policy', () => {
  it('reads a mapped order as ready to create', () => {
    const result = assessPurchaseOrder(base);
    expect(result.issues).toEqual([]);
    expect(result.disposition).toEqual({ kind: 'READY', operation: 'CREATE' });
  });

  it('rejects a non-positive quantity before any write', () => {
    const result = assessPurchaseOrder({
      ...base,
      subtotalPaise: 0,
      taxPaise: 0,
      grandTotalPaise: 0,
      items: [{ marketplaceSku: 'BK-RICE-1', quantity: 0, unitPricePaise: 14_200, lineTotalPaise: 0 }],
    });
    expect(result.disposition.kind).toBe('REJECTED');
    expect(result.issues.some((issue) => issue.type === 'INVALID_QUANTITY')).toBe(true);
  });

  it('holds an unknown SKU for an operator', () => {
    const result = assessPurchaseOrder({ ...base, skuMappings: new Map() });
    expect(result.disposition.kind).toBe('MANUAL');
    expect(result.issues[0]?.type).toBe('UNKNOWN_SKU');
  });

  it('requires approval before an amendment is sent', () => {
    const result = assessPurchaseOrder({ ...base, hasActiveOmsLink: true });
    expect(result.disposition).toMatchObject({ kind: 'APPROVAL', operation: 'AMEND' });
  });

  it('matches an OMS order only when the commercial payload agrees', () => {
    const expected = {
      externalReference: 'blinkit:brand:PO-1',
      warehouseId: 'OMS-BLR',
      currency: 'INR' as const,
      taxPaise: 1_420,
      sourceRevision: 1,
      items: [{ sku: 'RI-BAS-1', quantity: 2, unitPricePaise: 14_200 }],
    };
    expect(
      ordersMatch(
        {
          ...expected,
          status: 'OPEN',
          subtotalPaise: 28_400,
          grandTotalPaise: 29_820,
        },
        expected,
      ),
    ).toBe(true);
    expect(
      ordersMatch(
        {
          ...expected,
          status: 'OPEN',
          subtotalPaise: 28_400,
          grandTotalPaise: 29_820,
          items: [{ sku: 'RI-BAS-1', quantity: 1, unitPricePaise: 14_200 }],
        },
        expected,
      ),
    ).toBe(false);
  });
});
