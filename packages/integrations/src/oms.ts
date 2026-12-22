import {
  AdapterError,
  HealthSchema,
  OmsFindSchema,
  OmsListSchema,
  OmsOrderSchema,
  type OmsAdapter,
  type OmsOrder,
  type OmsWrite,
  type Page,
} from '@pobridge/contracts';
import { adapterFetch } from './http';

export class MockOmsAdapter implements OmsAdapter {
  readonly provider = 'MOCK_OMS' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  async health(): Promise<{ ok: boolean; detail: string }> {
    try {
      const payload = await adapterFetch({
        system: 'oms',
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

  async createOrder(input: OmsWrite, idempotencyKey: string): Promise<OmsOrder> {
    return this.parseOrder(
      await adapterFetch({
        system: 'oms',
        operation: 'create',
        url: `${this.baseUrl}/v1/orders`,
        token: this.token,
        method: 'POST',
        body: input,
        idempotencyKey,
      }),
    );
  }

  async amendOrder(omsOrderId: string, input: OmsWrite, idempotencyKey: string): Promise<OmsOrder> {
    return this.parseOrder(
      await adapterFetch({
        system: 'oms',
        operation: 'amend',
        url: `${this.baseUrl}/v1/orders/${encodeURIComponent(omsOrderId)}`,
        token: this.token,
        method: 'PATCH',
        body: input,
        idempotencyKey,
      }),
    );
  }

  async cancelOrder(omsOrderId: string, idempotencyKey: string): Promise<OmsOrder> {
    return this.parseOrder(
      await adapterFetch({
        system: 'oms',
        operation: 'cancel',
        url: `${this.baseUrl}/v1/orders/${encodeURIComponent(omsOrderId)}/cancel`,
        token: this.token,
        method: 'POST',
        idempotencyKey,
      }),
    );
  }

  async findByExternalReference(externalReference: string): Promise<OmsOrder | null> {
    const url = new URL(`${this.baseUrl}/v1/orders`);
    url.searchParams.set('external_reference', externalReference);
    const payload = await adapterFetch({
      system: 'oms',
      operation: 'find',
      url: url.toString(),
      token: this.token,
    });
    const parsed = OmsFindSchema.safeParse(payload);
    if (!parsed.success) throw new AdapterError('OMS lookup response was invalid', 'INVALID_RESPONSE');
    return parsed.data.data;
  }

  async getOrder(omsOrderId: string): Promise<OmsOrder> {
    const payload = await adapterFetch({
      system: 'oms',
      operation: 'get',
      url: `${this.baseUrl}/v1/orders/${encodeURIComponent(omsOrderId)}`,
      token: this.token,
    });
    return this.parseOrder(payload);
  }

  async listOrders(input: { cursor: string | null; limit: number }): Promise<Page<OmsOrder>> {
    const url = new URL(`${this.baseUrl}/v1/orders`);
    url.searchParams.set('limit', String(input.limit));
    if (input.cursor) url.searchParams.set('cursor', input.cursor);
    const payload = await adapterFetch({
      system: 'oms',
      operation: 'list',
      url: url.toString(),
      token: this.token,
    });
    const parsed = OmsListSchema.safeParse(payload);
    if (!parsed.success) throw new AdapterError('OMS list response was invalid', 'INVALID_RESPONSE');
    return {
      items: parsed.data.data,
      nextCursor: parsed.data.page.has_more ? parsed.data.page.next_cursor : null,
    };
  }

  private parseOrder(payload: unknown): OmsOrder {
    const body = payload as { data?: unknown };
    const parsed = OmsOrderSchema.safeParse(body.data ?? payload);
    if (!parsed.success) throw new AdapterError('OMS order response was invalid', 'INVALID_RESPONSE');
    return parsed.data;
  }
}
