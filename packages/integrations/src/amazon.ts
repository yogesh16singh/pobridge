import { AmazonCustomerOrderSchema, type AmazonCustomerOrder, type CustomerOrderAdapter } from '@pobridge/contracts';

const SAMPLE: unknown[] = [
  {
    AmazonOrderId: '403-0000000-0000001',
    PurchaseDate: '2026-12-01T08:30:00.000Z',
    OrderStatus: 'Unshipped',
    OrderTotal: { CurrencyCode: 'INR', Amount: '499.00' },
    FulfillmentChannel: 'MFN',
  },
];

/**
 * Read-only example of an Amazon customer-order payload.
 * These are consumer orders, not Blinkit procurement purchase orders,
 * and this adapter is intentionally absent from the procurement registry.
 */
export class AmazonCustomerOrderAdapter implements CustomerOrderAdapter {
  readonly provider = 'AMAZON' as const;
  readonly kind = 'CUSTOMER_ORDER' as const;

  async listOrders(): Promise<AmazonCustomerOrder[]> {
    return SAMPLE.map((row) => AmazonCustomerOrderSchema.parse(row));
  }
}

export const PROCUREMENT_PROVIDERS = ['BLINKIT'] as const;
