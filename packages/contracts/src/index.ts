import { z } from 'zod';

export { canonicalJson, sha256Json } from './hash';

export class AdapterError extends Error {
  override readonly name = 'AdapterError';

  constructor(
    message: string,
    readonly code: 'TIMEOUT' | 'RATE_LIMIT' | 'HTTP' | 'INVALID_RESPONSE' | 'AUTH' | 'CONFLICT' | 'NETWORK',
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export const MarketplaceStatusSchema = z.enum([
  'OPEN',
  'CONFIRMED',
  'AMENDED',
  'CANCELLED',
  'CLOSED',
]);
export type MarketplaceStatus = z.infer<typeof MarketplaceStatusSchema>;

export const NormalizedLineSchema = z.object({
  lineNumber: z.number().int().positive(),
  marketplaceSku: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int(),
  unitPricePaise: z.number().int(),
  lineTotalPaise: z.number().int(),
});

export const NormalizedPurchaseOrderSchema = z.object({
  externalId: z.string().min(1),
  sourceRevision: z.number().int().positive(),
  updatedAt: z.string().datetime(),
  marketplaceStatus: MarketplaceStatusSchema,
  currency: z.string().min(1),
  orderDate: z.string().datetime(),
  deliveryDate: z.string().datetime().nullable(),
  warehouseExternalId: z.string().min(1),
  subtotalPaise: z.number().int(),
  taxPaise: z.number().int(),
  grandTotalPaise: z.number().int(),
  items: z.array(NormalizedLineSchema).min(1),
  raw: z.unknown(),
});
export type NormalizedPurchaseOrder = z.infer<typeof NormalizedPurchaseOrderSchema>;

export const PageSchema = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
  });

export const BlinkitLineSchema = z.object({
  line_number: z.number().int().positive(),
  sku: z.string().min(1),
  product_name: z.string().min(1),
  quantity: z.number().int(),
  unit_price_paise: z.number().int(),
  line_total_paise: z.number().int(),
});

export const BlinkitPurchaseOrderSchema = z.object({
  id: z.string().min(1),
  revision: z.number().int().positive(),
  status: z.enum(['open', 'confirmed', 'amended', 'cancelled', 'closed']),
  currency: z.string(),
  warehouse_id: z.string().min(1),
  order_date: z.string().datetime(),
  delivery_date: z.string().datetime().nullable(),
  subtotal_paise: z.number().int(),
  tax_paise: z.number().int(),
  grand_total_paise: z.number().int(),
  updated_at: z.string().datetime(),
  items: z.array(BlinkitLineSchema).min(1),
});
export type BlinkitPurchaseOrder = z.infer<typeof BlinkitPurchaseOrderSchema>;

export const BlinkitListSchema = z.object({
  data: z.array(BlinkitPurchaseOrderSchema),
  page: z.object({
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
  }),
});

export const OmsLineSchema = z.object({
  lineNumber: z.number().int().positive(),
  sku: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().positive(),
  unitPricePaise: z.number().int().nonnegative(),
  lineTotalPaise: z.number().int().nonnegative(),
});

export const OmsOrderSchema = z.object({
  id: z.string().min(1),
  externalReference: z.string().min(1),
  status: z.enum(['OPEN', 'CANCELLED']),
  warehouseId: z.string().min(1),
  currency: z.literal('INR'),
  subtotalPaise: z.number().int().nonnegative(),
  taxPaise: z.number().int().nonnegative(),
  grandTotalPaise: z.number().int().nonnegative(),
  sourceRevision: z.number().int().positive(),
  items: z.array(OmsLineSchema).min(1),
  updatedAt: z.string().datetime(),
});
export type OmsOrder = z.infer<typeof OmsOrderSchema>;

export const OmsWriteSchema = z.object({
  externalReference: z.string().min(1),
  warehouseId: z.string().min(1),
  currency: z.literal('INR'),
  taxPaise: z.number().int().nonnegative(),
  sourceRevision: z.number().int().positive(),
  items: z
    .array(
      z.object({
        lineNumber: z.number().int().positive(),
        sku: z.string().min(1),
        name: z.string().min(1),
        quantity: z.number().int().positive(),
        unitPricePaise: z.number().int().nonnegative(),
      }),
    )
    .min(1),
});
export type OmsWrite = z.infer<typeof OmsWriteSchema>;

export const OmsListSchema = z.object({
  data: z.array(OmsOrderSchema),
  page: z.object({
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
  }),
});

export const OmsFindSchema = z.object({
  data: OmsOrderSchema.nullable(),
});

export const HealthSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
});

export const AmazonCustomerOrderSchema = z.object({
  AmazonOrderId: z.string().min(1),
  PurchaseDate: z.string().datetime(),
  OrderStatus: z.enum(['Pending', 'Unshipped', 'Shipped', 'Canceled']),
  OrderTotal: z.object({
    CurrencyCode: z.string(),
    Amount: z.string(),
  }),
  FulfillmentChannel: z.enum(['MFN', 'AFN']),
});
export type AmazonCustomerOrder = z.infer<typeof AmazonCustomerOrderSchema>;

export type Page<T> = { items: T[]; nextCursor: string | null };

export interface MarketplaceAdapter {
  readonly provider: 'BLINKIT';
  listPurchaseOrders(input: {
    updatedSince: Date;
    cursor: string | null;
    limit: number;
  }): Promise<Page<NormalizedPurchaseOrder>>;
  getPurchaseOrder(externalId: string): Promise<NormalizedPurchaseOrder>;
  health(): Promise<{ ok: boolean; detail: string }>;
}

export interface OmsAdapter {
  readonly provider: 'MOCK_OMS';
  health(): Promise<{ ok: boolean; detail: string }>;
  createOrder(input: OmsWrite, idempotencyKey: string): Promise<OmsOrder>;
  amendOrder(omsOrderId: string, input: OmsWrite, idempotencyKey: string): Promise<OmsOrder>;
  cancelOrder(omsOrderId: string, idempotencyKey: string): Promise<OmsOrder>;
  findByExternalReference(externalReference: string): Promise<OmsOrder | null>;
  getOrder(omsOrderId: string): Promise<OmsOrder>;
  listOrders(input: { cursor: string | null; limit: number }): Promise<Page<OmsOrder>>;
}

export interface CustomerOrderAdapter {
  readonly provider: 'AMAZON';
  readonly kind: 'CUSTOMER_ORDER';
  listOrders(): Promise<AmazonCustomerOrder[]>;
}

export const AgentOutputSchema = z.object({
  proposedAction: z.enum(['SUGGEST_MAPPING', 'EXPLAIN', 'NO_ACTION', 'MANUAL_REVIEW']),
  reason: z.string().min(1),
  supportingEvidence: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  suggestedMapping: z
    .object({
      marketplaceSku: z.string(),
      omsProductId: z.string(),
      omsSku: z.string(),
    })
    .nullable(),
  source: z.enum(['llm', 'mock']).default('mock'),
});
export type AgentOutput = z.infer<typeof AgentOutputSchema>;

export const QUEUE_NAMES = {
  discovery: 'po-discovery',
  validation: 'po-validation',
  sync: 'po-sync',
  reconciliation: 'po-reconciliation',
  outbox: 'outbox-dispatch',
  deadLetter: 'po-dead-letter',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export type JobEnqueuer = {
  enqueue(
    queue: QueueName,
    data: Record<string, unknown>,
    opts?: { jobId?: string; delayMs?: number },
  ): Promise<void>;
};

const statusMap = {
  open: 'OPEN',
  confirmed: 'CONFIRMED',
  amended: 'AMENDED',
  cancelled: 'CANCELLED',
  closed: 'CLOSED',
} as const;

export function normalizeBlinkitPurchaseOrder(raw: unknown): NormalizedPurchaseOrder {
  const parsed = BlinkitPurchaseOrderSchema.parse(raw);
  const normalized = {
    externalId: parsed.id,
    sourceRevision: parsed.revision,
    updatedAt: parsed.updated_at,
    marketplaceStatus: statusMap[parsed.status],
    currency: parsed.currency,
    orderDate: parsed.order_date,
    deliveryDate: parsed.delivery_date,
    warehouseExternalId: parsed.warehouse_id,
    subtotalPaise: parsed.subtotal_paise,
    taxPaise: parsed.tax_paise,
    grandTotalPaise: parsed.grand_total_paise,
    items: parsed.items.map((item) => ({
      lineNumber: item.line_number,
      marketplaceSku: item.sku,
      name: item.product_name,
      quantity: item.quantity,
      unitPricePaise: item.unit_price_paise,
      lineTotalPaise: item.line_total_paise,
    })),
    raw: parsed,
  };
  return NormalizedPurchaseOrderSchema.parse(normalized);
}
