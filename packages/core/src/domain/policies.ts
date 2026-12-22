import type { MarketplaceStatus } from '@pobridge/contracts';

export type PolicyIssue = {
  type:
    | 'UNKNOWN_SKU'
    | 'AMBIGUOUS_MAPPING'
    | 'MISSING_WAREHOUSE_MAPPING'
    | 'INVALID_QUANTITY'
    | 'MONETARY_MISMATCH'
    | 'UNSUPPORTED_CURRENCY'
    | 'INVALID_DELIVERY_DATE'
    | 'UNSUPPORTED_MARKETPLACE_STATUS'
    | 'DUPLICATE_REFERENCE'
    | 'UNSUPPORTED_CHANGE';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  message: string;
  expected?: unknown;
  actual?: unknown;
};

export type SyncOperation = 'CREATE' | 'AMEND' | 'CANCEL';

export type Disposition =
  | { kind: 'REJECTED' }
  | { kind: 'MANUAL' }
  | { kind: 'CANCEL_LOCAL' }
  | { kind: 'APPROVAL'; operation: SyncOperation | 'MAP_SKU'; reason: string }
  | { kind: 'READY'; operation: SyncOperation };

type MappingStatus = 'APPROVED' | 'PENDING' | 'AMBIGUOUS' | 'REJECTED';

export type PolicyInput = {
  currency: string;
  marketplaceStatus: MarketplaceStatus;
  orderDate: Date;
  deliveryDate: Date | null;
  subtotalPaise: number;
  taxPaise: number;
  grandTotalPaise: number;
  items: Array<{
    marketplaceSku: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
  skuMappings: Map<string, { status: MappingStatus }>;
  warehouseMapped: boolean;
  hasActiveOmsLink: boolean;
  referenceOwnedByOther: boolean;
  approvalThresholdPaise: number;
  requireApprovalForAmendment: boolean;
  requireApprovalForCancellation: boolean;
  autoSyncEnabled: boolean;
};

export function assessPurchaseOrder(input: PolicyInput): { issues: PolicyIssue[]; disposition: Disposition } {
  const issues: PolicyIssue[] = [];

  if (input.currency !== 'INR') {
    issues.push({
      type: 'UNSUPPORTED_CURRENCY',
      severity: 'HIGH',
      message: `Currency ${input.currency} is not supported. POBridge posts INR only.`,
      expected: 'INR',
      actual: input.currency,
    });
  }

  if (input.referenceOwnedByOther) {
    issues.push({
      type: 'DUPLICATE_REFERENCE',
      severity: 'CRITICAL',
      message: 'The external business reference is already linked to another purchase order.',
    });
  }

  if (input.marketplaceStatus === 'CLOSED') {
    issues.push({
      type: 'UNSUPPORTED_MARKETPLACE_STATUS',
      severity: 'HIGH',
      message: 'Closed marketplace purchase orders are not synchronized automatically.',
      expected: 'OPEN, CONFIRMED, AMENDED, or CANCELLED',
      actual: input.marketplaceStatus,
    });
  }

  if (input.deliveryDate && input.deliveryDate.getTime() < input.orderDate.getTime()) {
    issues.push({
      type: 'INVALID_DELIVERY_DATE',
      severity: 'HIGH',
      message: 'Delivery date is earlier than the order date.',
      expected: input.orderDate.toISOString(),
      actual: input.deliveryDate.toISOString(),
    });
  }

  let computedSubtotal = 0;
  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      issues.push({
        type: 'INVALID_QUANTITY',
        severity: 'HIGH',
        message: `Quantity for ${item.marketplaceSku} must be a positive integer.`,
        expected: '> 0',
        actual: item.quantity,
      });
    }
    if (!Number.isInteger(item.unitPricePaise) || item.unitPricePaise < 0) {
      issues.push({
        type: 'MONETARY_MISMATCH',
        severity: 'CRITICAL',
        message: `Unit price for ${item.marketplaceSku} must be a non-negative integer number of paise.`,
        actual: item.unitPricePaise,
      });
    }
    const expectedLine = item.quantity * item.unitPricePaise;
    if (item.lineTotalPaise !== expectedLine) {
      issues.push({
        type: 'MONETARY_MISMATCH',
        severity: 'CRITICAL',
        message: `Line total for ${item.marketplaceSku} does not equal quantity times unit price.`,
        expected: expectedLine,
        actual: item.lineTotalPaise,
      });
    } else if (item.quantity > 0 && item.unitPricePaise >= 0) {
      computedSubtotal += expectedLine;
    }
    const mapping = input.skuMappings.get(item.marketplaceSku);
    if (!mapping) {
      issues.push({
        type: 'UNKNOWN_SKU',
        severity: 'HIGH',
        message: `No SKU mapping exists for ${item.marketplaceSku}.`,
        expected: 'approved mapping',
        actual: item.marketplaceSku,
      });
    } else if (mapping.status === 'AMBIGUOUS' || mapping.status === 'PENDING') {
      issues.push({
        type: 'AMBIGUOUS_MAPPING',
        severity: 'HIGH',
        message: `SKU ${item.marketplaceSku} has a ${mapping.status.toLowerCase()} mapping and needs a decision.`,
        actual: mapping.status,
      });
    } else if (mapping.status === 'REJECTED') {
      issues.push({
        type: 'UNKNOWN_SKU',
        severity: 'HIGH',
        message: `SKU mapping for ${item.marketplaceSku} was rejected.`,
        actual: mapping.status,
      });
    }
  }

  if (input.subtotalPaise !== computedSubtotal && !issues.some((issue) => issue.type === 'INVALID_QUANTITY')) {
    issues.push({
      type: 'MONETARY_MISMATCH',
      severity: 'CRITICAL',
      message: 'Header subtotal does not equal the sum of line totals.',
      expected: computedSubtotal,
      actual: input.subtotalPaise,
    });
  }
  if (!Number.isInteger(input.taxPaise) || input.taxPaise < 0) {
    issues.push({
      type: 'MONETARY_MISMATCH',
      severity: 'CRITICAL',
      message: 'Tax must be a non-negative integer number of paise.',
      actual: input.taxPaise,
    });
  }
  if (input.grandTotalPaise !== input.subtotalPaise + input.taxPaise) {
    issues.push({
      type: 'MONETARY_MISMATCH',
      severity: 'CRITICAL',
      message: 'Grand total does not equal subtotal plus tax.',
      expected: input.subtotalPaise + input.taxPaise,
      actual: input.grandTotalPaise,
    });
  }
  if (!input.warehouseMapped) {
    issues.push({
      type: 'MISSING_WAREHOUSE_MAPPING',
      severity: 'HIGH',
      message: 'No warehouse mapping exists for this purchase order.',
    });
  }

  const hard = issues.some((issue) =>
    ['INVALID_QUANTITY', 'MONETARY_MISMATCH', 'UNSUPPORTED_CURRENCY', 'INVALID_DELIVERY_DATE', 'UNSUPPORTED_MARKETPLACE_STATUS', 'DUPLICATE_REFERENCE'].includes(
      issue.type,
    ),
  );
  if (hard) return { issues, disposition: { kind: 'REJECTED' } };

  const manual = issues.some((issue) => issue.type === 'UNKNOWN_SKU' || issue.type === 'MISSING_WAREHOUSE_MAPPING');
  if (manual) return { issues, disposition: { kind: 'MANUAL' } };

  if (issues.some((issue) => issue.type === 'AMBIGUOUS_MAPPING')) {
    return {
      issues,
      disposition: {
        kind: 'APPROVAL',
        operation: 'MAP_SKU',
        reason: 'An ambiguous or pending SKU mapping must be approved before synchronization.',
      },
    };
  }

  if (input.marketplaceStatus === 'CANCELLED') {
    if (!input.hasActiveOmsLink) return { issues, disposition: { kind: 'CANCEL_LOCAL' } };
    if (input.requireApprovalForCancellation) {
      return {
        issues,
        disposition: {
          kind: 'APPROVAL',
          operation: 'CANCEL',
          reason: 'Cancellation changes an order that already exists in the OMS.',
        },
      };
    }
    return { issues, disposition: { kind: 'READY', operation: 'CANCEL' } };
  }

  const operation: SyncOperation = input.hasActiveOmsLink ? 'AMEND' : 'CREATE';
  if (operation === 'AMEND' && input.requireApprovalForAmendment) {
    return {
      issues,
      disposition: {
        kind: 'APPROVAL',
        operation: 'AMEND',
        reason: 'An amendment changes an order that already exists in the OMS.',
      },
    };
  }
  if (operation === 'CREATE' && (!input.autoSyncEnabled || input.grandTotalPaise > input.approvalThresholdPaise)) {
    return {
      issues,
      disposition: {
        kind: 'APPROVAL',
        operation: 'CREATE',
        reason: input.autoSyncEnabled
          ? 'The purchase order total is above the brand automatic-processing threshold.'
          : 'Automatic synchronization is disabled for this brand.',
      },
    };
  }
  return { issues, disposition: { kind: 'READY', operation } };
}

export function ordersMatch(
  actual: {
    externalReference: string;
    warehouseId: string;
    currency: string;
    taxPaise: number;
    sourceRevision: number;
    subtotalPaise: number;
    grandTotalPaise: number;
    status: 'OPEN' | 'CANCELLED';
    items: Array<{ sku: string; quantity: number; unitPricePaise: number }>;
  },
  expected: {
    externalReference: string;
    warehouseId: string;
    currency: 'INR';
    taxPaise: number;
    sourceRevision: number;
    items: Array<{ sku: string; quantity: number; unitPricePaise: number }>;
  },
): boolean {
  const subtotal = expected.items.reduce((sum, item) => sum + item.quantity * item.unitPricePaise, 0);
  if (actual.status !== 'OPEN') return false;
  if (actual.externalReference !== expected.externalReference) return false;
  if (actual.warehouseId !== expected.warehouseId) return false;
  if (actual.currency !== expected.currency) return false;
  if (actual.taxPaise !== expected.taxPaise) return false;
  if (actual.sourceRevision !== expected.sourceRevision) return false;
  if (actual.subtotalPaise !== subtotal) return false;
  if (actual.grandTotalPaise !== subtotal + expected.taxPaise) return false;
  if (actual.items.length !== expected.items.length) return false;
  return expected.items.every((item, index) => {
    const found = actual.items[index];
    return (
      found?.sku === item.sku &&
      found.quantity === item.quantity &&
      found.unitPricePaise === item.unitPricePaise
    );
  });
}
