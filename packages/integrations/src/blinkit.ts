import {
  AdapterError,
  BlinkitListSchema,
  BlinkitPurchaseOrderSchema,
  HealthSchema,
  normalizeBlinkitPurchaseOrder,
  type MarketplaceAdapter,
  type NormalizedPurchaseOrder,
  type Page,
} from '@pobridge/contracts';
import { adapterFetch } from './http';

export class BlinkitMarketplaceAdapter implements MarketplaceAdapter {
  readonly provider = 'BLINKIT' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  async listPurchaseOrders(input: {
    updatedSince: Date;
    cursor: string | null;
    limit: number;
  }): Promise<Page<NormalizedPurchaseOrder>> {
    const url = new URL(`${this.baseUrl}/v1/purchase-orders`);
    url.searchParams.set('updated_since', input.updatedSince.toISOString());
    url.searchParams.set('limit', String(input.limit));
    if (input.cursor) url.searchParams.set('cursor', input.cursor);
    const payload = await adapterFetch({
      system: 'blinkit',
      operation: 'list',
      url: url.toString(),
      token: this.token,
    });
    const parsed = BlinkitListSchema.safeParse(payload);
    if (!parsed.success) {
      throw new AdapterError('Blinkit list response did not match the simulated contract', 'INVALID_RESPONSE');
    }
    return {
      items: parsed.data.data.map((row) => normalizeBlinkitPurchaseOrder(row)),
      nextCursor: parsed.data.page.has_more ? parsed.data.page.next_cursor : null,
    };
  }

  async getPurchaseOrder(externalId: string): Promise<NormalizedPurchaseOrder> {
    const payload = await adapterFetch({
      system: 'blinkit',
      operation: 'get',
      url: `${this.baseUrl}/v1/purchase-orders/${encodeURIComponent(externalId)}`,
      token: this.token,
    });
    const body = payload as { data?: unknown };
    const parsed = BlinkitPurchaseOrderSchema.safeParse(body.data ?? payload);
    if (!parsed.success) {
      throw new AdapterError('Blinkit purchase order response did not match the simulated contract', 'INVALID_RESPONSE');
    }
    return normalizeBlinkitPurchaseOrder(parsed.data);
  }

  async health(): Promise<{ ok: boolean; detail: string }> {
    try {
      const payload = await adapterFetch({
        system: 'blinkit',
        operation: 'health',
        url: `${this.baseUrl}/health`,
        token: this.token,
      });
      const parsed = HealthSchema.safeParse(payload);
      return parsed.success ? { ok: true, detail: parsed.data.service } : { ok: false, detail: 'Unexpected health payload' };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : 'Health check failed' };
    }
  }
}
