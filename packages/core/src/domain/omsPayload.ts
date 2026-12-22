import { OmsWriteSchema, sha256Json, type OmsWrite } from '@pobridge/contracts';

export type MappedItem = {
  lineNumber: number;
  marketplaceSku: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  omsSku?: string;
  productName?: string;
};

export function buildOmsWrite(input: {
  externalReference: string;
  warehouseId: string;
  taxPaise: number;
  sourceRevision: number;
  items: MappedItem[];
}): OmsWrite {
  return OmsWriteSchema.parse({
    externalReference: input.externalReference,
    warehouseId: input.warehouseId,
    currency: 'INR',
    taxPaise: input.taxPaise,
    sourceRevision: input.sourceRevision,
    items: input.items.map((item) => ({
      lineNumber: item.lineNumber,
      sku: item.omsSku ?? item.marketplaceSku,
      name: item.productName ?? item.name,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
    })),
  });
}

export function hashOmsWrite(write: OmsWrite): string {
  return sha256Json(write);
}

export function hashCancellation(input: {
  externalReference: string;
  sourceRevision: number;
  omsOrderId: string | null;
}): string {
  return sha256Json({ operation: 'CANCEL', ...input });
}

export function hashMappingDecision(input: {
  sourceRevision: number;
  items: Array<{ marketplaceSku: string; omsProductId: string | null; status: string }>;
}): string {
  return sha256Json({ operation: 'MAP_SKU', ...input });
}
