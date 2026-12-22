import { env } from '@pobridge/config';
import { PrismaClient } from '@prisma/client';
import { CATALOG, DEMO_PASSWORD, WAREHOUSES } from '../src/catalog';
import { hashPassword } from '../src/password';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const passwordHash = hashPassword(DEMO_PASSWORD);

  const northstar = await prisma.brand.upsert({
    where: { slug: 'northstar' },
    update: {
      name: 'Northstar Grocery',
      approvalThresholdPaise: 5_000_000,
      requireApprovalForAmendment: true,
      requireApprovalForCancellation: true,
      autoSyncEnabled: true,
    },
    create: {
      name: 'Northstar Grocery',
      slug: 'northstar',
      approvalThresholdPaise: 5_000_000,
      requireApprovalForAmendment: true,
      requireApprovalForCancellation: true,
      autoSyncEnabled: true,
    },
  });

  const southwind = await prisma.brand.upsert({
    where: { slug: 'southwind' },
    update: { name: 'Southwind Foods' },
    create: {
      name: 'Southwind Foods',
      slug: 'southwind',
      approvalThresholdPaise: 5_000_000,
      requireApprovalForAmendment: true,
      requireApprovalForCancellation: true,
      autoSyncEnabled: true,
    },
  });

  const users = [
    { email: 'operator@northstar.demo', name: 'Asha Menon', brandId: northstar.id, role: 'OPERATOR' as const },
    { email: 'approver@northstar.demo', name: 'Rohit Kapoor', brandId: northstar.id, role: 'APPROVER' as const },
    { email: 'admin@northstar.demo', name: 'Neha Iyer', brandId: northstar.id, role: 'ADMIN' as const },
    { email: 'operator@southwind.demo', name: 'Vikram Shah', brandId: southwind.id, role: 'OPERATOR' as const },
  ];

  for (const user of users) {
    const row = await prisma.user.upsert({
      where: { email: user.email },
      update: { name: user.name },
      create: { email: user.email, name: user.name, passwordHash },
    });
    await prisma.brandMembership.upsert({
      where: { brandId_userId: { brandId: user.brandId, userId: row.id } },
      update: { role: user.role },
      create: { brandId: user.brandId, userId: row.id, role: user.role },
    });
  }

  await prisma.integration.upsert({
    where: {
      brandId_provider_kind: { brandId: northstar.id, provider: 'BLINKIT', kind: 'MARKETPLACE' },
    },
    update: { baseUrl: env.BLINKIT_BASE_URL, credentialToken: env.BLINKIT_API_TOKEN, mode: 'ACTIVE' },
    create: {
      brandId: northstar.id,
      kind: 'MARKETPLACE',
      provider: 'BLINKIT',
      name: 'Blinkit procurement (simulated)',
      mode: 'ACTIVE',
      baseUrl: env.BLINKIT_BASE_URL,
      credentialToken: env.BLINKIT_API_TOKEN,
    },
  });

  await prisma.integration.upsert({
    where: {
      brandId_provider_kind: { brandId: northstar.id, provider: 'MOCK_OMS', kind: 'OMS' },
    },
    update: { baseUrl: env.OMS_BASE_URL, credentialToken: env.OMS_API_TOKEN, mode: 'ACTIVE' },
    create: {
      brandId: northstar.id,
      kind: 'OMS',
      provider: 'MOCK_OMS',
      name: 'Northstar OMS (mock)',
      mode: 'ACTIVE',
      baseUrl: env.OMS_BASE_URL,
      credentialToken: env.OMS_API_TOKEN,
    },
  });

  await prisma.integration.upsert({
    where: {
      brandId_provider_kind: { brandId: northstar.id, provider: 'AMAZON', kind: 'MARKETPLACE' },
    },
    update: { mode: 'SHADOW' },
    create: {
      brandId: northstar.id,
      kind: 'MARKETPLACE',
      provider: 'AMAZON',
      name: 'Amazon customer orders (read-only example)',
      mode: 'SHADOW',
      baseUrl: 'https://sellingpartner.example.invalid',
      credentialToken: 'not-used',
    },
  });

  for (const product of CATALOG) {
    await prisma.skuMapping.upsert({
      where: { brandId_marketplaceSku: { brandId: northstar.id, marketplaceSku: product.marketplaceSku } },
      update: {
        omsProductId: product.omsProductId,
        omsSku: product.omsSku,
        productName: product.name,
        status: 'APPROVED',
      },
      create: {
        brandId: northstar.id,
        marketplaceSku: product.marketplaceSku,
        omsProductId: product.omsProductId,
        omsSku: product.omsSku,
        productName: product.name,
        status: 'APPROVED',
      },
    });
    await prisma.simProduct.upsert({
      where: { omsProductId: product.omsProductId },
      update: { sku: product.omsSku, name: product.name, unitPricePaise: product.unitPricePaise },
      create: {
        omsProductId: product.omsProductId,
        sku: product.omsSku,
        name: product.name,
        unitPricePaise: product.unitPricePaise,
      },
    });
  }

  await prisma.skuMapping.upsert({
    where: { brandId_marketplaceSku: { brandId: northstar.id, marketplaceSku: 'BK-AMBIGUOUS-1' } },
    update: { status: 'AMBIGUOUS', productName: 'Ambiguous sample SKU' },
    create: {
      brandId: northstar.id,
      marketplaceSku: 'BK-AMBIGUOUS-1',
      omsProductId: 'PRD-RICE',
      omsSku: 'RI-BAS-1',
      productName: 'Ambiguous sample SKU',
      status: 'AMBIGUOUS',
    },
  });

  for (const warehouse of WAREHOUSES) {
    await prisma.warehouseMapping.upsert({
      where: {
        brandId_marketplaceWarehouseId: {
          brandId: northstar.id,
          marketplaceWarehouseId: warehouse.marketplaceWarehouseId,
        },
      },
      update: { omsWarehouseId: warehouse.omsWarehouseId, warehouseName: warehouse.name },
      create: {
        brandId: northstar.id,
        marketplaceWarehouseId: warehouse.marketplaceWarehouseId,
        omsWarehouseId: warehouse.omsWarehouseId,
        warehouseName: warehouse.name,
      },
    });
    await prisma.simWarehouse.upsert({
      where: { omsWarehouseId: warehouse.omsWarehouseId },
      update: { name: warehouse.name },
      create: { omsWarehouseId: warehouse.omsWarehouseId, name: warehouse.name },
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error: unknown) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
