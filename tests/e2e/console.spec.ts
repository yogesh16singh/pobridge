import path from 'node:path';
import { expect, test } from '@playwright/test';

const shots = path.resolve(process.cwd(), 'docs/screenshots');

test('operator reviews the console and seeds purchase orders', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to POBridge' })).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'login.png'), fullPage: true });
  await page.getByLabel('Email').fill('operator@northstar.demo');
  await page.getByLabel('Password').fill('demo-pass');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

  await page.getByRole('link', { name: 'Demo Lab' }).click();
  await expect(page.getByRole('heading', { name: 'Demo Lab' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset demo data' }).click();
  await expect(page.getByText('"reset": true')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Seed 40 valid purchase orders' }).click();
  await expect(page.getByText('"created": 40')).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: path.join(shots, 'demo-lab.png'), fullPage: true });

  await page.getByRole('link', { name: 'Purchase orders' }).click();
  await expect(page.getByRole('heading', { name: 'Purchase orders' })).toBeVisible();
  await expect
    .poll(
      async () => {
        const response = await page.request.get('/api/purchase-orders?page=1&pageSize=100', {
          headers: { authorization: `Bearer ${await page.evaluate(() => sessionStorage.getItem('pobridge.token'))}` },
        });
        const body = (await response.json()) as { data: Array<{ status: string }> };
        return body.data.filter((row) => row.status === 'SYNCED' || row.status === 'RECONCILED').length;
      },
      { timeout: 60_000 },
    )
    .toBe(40);
  await page.reload();
  await expect(page.getByRole('cell', { name: /^synced$/i }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: /^ready to sync$/i })).toHaveCount(0);
  await expect(page.getByText('40 orders · page 1')).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'purchase-orders.png'), fullPage: true });

  await page.getByRole('textbox', { name: 'Search purchase orders' }).fill('PO-0001');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('link', { name: 'PO-0001' })).toBeVisible();
  await page.getByRole('link', { name: 'PO-0001' }).click();
  await expect(page.getByRole('heading', { name: 'PO-0001' })).toBeVisible();
  await expect(page.getByText('Raw marketplace payload')).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'purchase-order.png'), fullPage: true });

  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.reload();
        const card = page.locator('section, div').filter({ hasText: /^Orders synchronized/i }).last();
        return (await card.innerText()).replace(/\s+/g, ' ');
      },
      { timeout: 60_000 },
    )
    .toContain('40');
  await page.screenshot({ path: path.join(shots, 'overview.png'), fullPage: true });

  await page.getByRole('link', { name: 'Demo Lab' }).click();
  await page.getByRole('button', { name: 'Generate an unknown SKU' }).click();
  await expect(page.getByText(/PO-UNKNOWN-/)).toBeVisible({ timeout: 30_000 });

  await page.getByRole('link', { name: 'Exceptions' }).click();
  await expect(page.getByRole('heading', { name: 'Exceptions' })).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.reload();
        return page.getByText(/unknown sku/i).count();
      },
      { timeout: 45_000 },
    )
    .toBeGreaterThan(0);
  await page.screenshot({ path: path.join(shots, 'exceptions.png'), fullPage: true });

  await page.getByRole('link', { name: 'Reconciliation' }).click();
  await expect(page.getByRole('heading', { name: 'Reconciliation' })).toBeVisible();
  await page.getByRole('button', { name: 'Run reconciliation' }).click();
  await expect(page.getByText(/^complete$/i).first()).toBeVisible({ timeout: 45_000 });
  await page.screenshot({ path: path.join(shots, 'reconciliation.png'), fullPage: true });

  await page.getByRole('link', { name: 'Integrations' }).click();
  await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'integrations.png'), fullPage: true });

  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search audit events' }).fill('po.synced');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('po.synced').first()).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'audit.png'), fullPage: true });
});
