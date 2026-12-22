import { describe, expect, it } from 'vitest';
import { sha256Json } from './hash';
import { normalizeBlinkitPurchaseOrder } from './index';

describe('Blinkit normalization', () => {
  it('converts the simulated payload into the shared purchase order contract', () => {
    const normalized = normalizeBlinkitPurchaseOrder({
      id: 'PO-1',
      revision: 2,
      status: 'amended',
      currency: 'INR',
      warehouse_id: 'BLR-WH-1',
      order_date: '2026-12-01T00:00:00.000Z',
      delivery_date: null,
      subtotal_paise: 14_200,
      tax_paise: 710,
      grand_total_paise: 14_910,
      updated_at: '2026-12-02T00:00:00.000Z',
      items: [
        {
          line_number: 1,
          sku: 'BK-RICE-1',
          product_name: 'Basmati rice 1kg',
          quantity: 1,
          unit_price_paise: 14_200,
          line_total_paise: 14_200,
        },
      ],
    });
    expect(normalized.marketplaceStatus).toBe('AMENDED');
    expect(normalized.externalId).toBe('PO-1');
    expect(normalized.items[0]?.marketplaceSku).toBe('BK-RICE-1');
    expect(normalized.grandTotalPaise).toBe(14_910);
  });

  it('hashes object key order stably', () => {
    expect(sha256Json({ b: 1, a: 2 })).toBe(sha256Json({ a: 2, b: 1 }));
  });
});
