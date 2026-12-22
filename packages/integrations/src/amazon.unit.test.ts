import { describe, expect, it } from 'vitest';
import { AmazonCustomerOrderAdapter, PROCUREMENT_PROVIDERS } from './amazon';

describe('Amazon customer-order example', () => {
  it('stays outside the procurement provider list', async () => {
    const adapter = new AmazonCustomerOrderAdapter();
    expect(adapter.kind).toBe('CUSTOMER_ORDER');
    expect(PROCUREMENT_PROVIDERS).toEqual(['BLINKIT']);
    const orders = await adapter.listOrders();
    expect(orders[0]?.AmazonOrderId).toBeTruthy();
    expect(orders[0]?.OrderTotal.CurrencyCode).toBe('INR');
  });
});
