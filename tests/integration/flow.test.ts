import '../support/load-env';
import { DEMO_PASSWORD, prisma } from '@pobridge/database';
import { env } from '@pobridge/config';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signSession } from '../../apps/api/src/auth';
import { createSimPo, startStack, stopStack } from '../support/stack';

describe('one purchase order through the running services', () => {
  beforeAll(async () => {
    const ctx = await startStack();
    await ctx.reset();
  });

  afterAll(async () => {
    await stopStack();
  });

  it('rejects a bad password and serves a ready health check', async () => {
    const ctx = await startStack();
    const health = await request(ctx.app).get('/health/live');
    expect(health.status).toBe(200);
    const ready = await request(ctx.app).get('/health/ready');
    expect(ready.status).toBe(200);
    const denied = await request(ctx.app).post('/api/auth/login').send({ email: 'operator@northstar.demo', password: 'wrong-pass' });
    expect(denied.status).toBe(401);
    const session = await request(ctx.app).post('/api/auth/login').send({ email: 'operator@northstar.demo', password: DEMO_PASSWORD });
    expect(session.status).toBe(200);
    expect(session.body.user.role).toBe('OPERATOR');
  });

  it('creates one OMS order and hides it from the other brand', async () => {
    const ctx = await startStack();
    const integration = await prisma.integration.findFirst({
      where: { brand: { slug: 'northstar' }, provider: 'BLINKIT' },
    });
    expect(integration).toBeTruthy();
    await createSimPo({ externalId: 'SLICE-1', quantity: 3 });
    await ctx.runtime.discovery.run(integration?.id ?? '', 'MANUAL');
    await ctx.drain();
    const po = await prisma.purchaseOrder.findFirst({ where: { externalPoId: 'SLICE-1' }, include: { omsLink: true } });
    expect(po?.status).toBe('SYNCED');
    expect(po?.omsLink?.externalReference).toContain('SLICE-1');
    const remote = await prisma.simOrder.findMany({ include: { items: true } });
    expect(remote).toHaveLength(1);
    expect(remote[0]?.items[0]?.quantity).toBe(3);
    expect(remote[0]?.items[0]?.sku).toBe('RI-BAS-1');

    const north = await prisma.user.findUnique({ where: { email: 'operator@northstar.demo' }, include: { memberships: true } });
    const south = await prisma.user.findUnique({ where: { email: 'operator@southwind.demo' }, include: { memberships: true } });
    const northMembership = north?.memberships[0];
    const southMembership = south?.memberships[0];
    expect(north && northMembership && south && southMembership).toBeTruthy();
    const own = await request(ctx.app)
      .get(`/api/purchase-orders/${po?.id}`)
      .set('authorization', `Bearer ${signSession({ userId: north!.id, brandId: northMembership!.brandId, role: northMembership!.role })}`);
    expect(own.status).toBe(200);
    const foreign = await request(ctx.app)
      .get(`/api/purchase-orders/${po?.id}`)
      .set('authorization', `Bearer ${signSession({ userId: south!.id, brandId: southMembership!.brandId, role: southMembership!.role })}`);
    expect(foreign.status).toBe(404);
  });

  it('keeps OMS idempotency keys stable and rejects a changed payload', async () => {
    const key = `integration-${Date.now()}`;
    const reference = `blinkit:test:${key}`;
    const body = {
      externalReference: reference,
      warehouseId: 'OMS-BLR',
      currency: 'INR',
      taxPaise: 0,
      sourceRevision: 1,
      items: [{ lineNumber: 1, sku: 'RI-BAS-1', name: 'Basmati rice 1kg', quantity: 1, unitPricePaise: 14_200 }],
    };
    const first = await omsCreate(key, body);
    const second = await omsCreate(key, body);
    expect(second.status).toBe(first.status);
    expect(second.body.data?.id).toBe(first.body.data?.id);
    expect(first.body.data?.id).toBeTruthy();
    const changed = await omsCreate(key, { ...body, taxPaise: 10 });
    expect(changed.status).toBe(409);
    const duplicateReference = await omsCreate(`${key}-other`, body);
    expect(duplicateReference.status).toBe(409);
  });
});

function omsCreate(key: string, body: unknown) {
  return fetch(`${env.OMS_BASE_URL}/v1/orders`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.OMS_API_TOKEN}`,
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify(body),
  }).then(async (response) => ({ status: response.status, body: (await response.json()) as { data?: { id?: string } } }));
}
