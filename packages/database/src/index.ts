import { PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: ['error'],
});

export { hashPassword, verifyPassword } from './password';
export { CATALOG, DEMO_PASSWORD, NORTHSTAR_SLUG, OTHER_BRAND_SLUG, WAREHOUSES } from './catalog';
export type { CatalogProduct } from './catalog';
