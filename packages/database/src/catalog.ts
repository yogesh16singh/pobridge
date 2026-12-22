export type CatalogProduct = {
  omsProductId: string;
  omsSku: string;
  marketplaceSku: string;
  name: string;
  unitPricePaise: number;
};

export const CATALOG: CatalogProduct[] = [
  { omsProductId: 'PRD-ATTA', omsSku: 'AT-RICE-1', marketplaceSku: 'BK-ATTA-5', name: 'Atta 5kg', unitPricePaise: 28_500 },
  { omsProductId: 'PRD-RICE', omsSku: 'RI-BAS-1', marketplaceSku: 'BK-RICE-1', name: 'Basmati rice 1kg', unitPricePaise: 14_200 },
  { omsProductId: 'PRD-OIL', omsSku: 'OL-SUN-1', marketplaceSku: 'BK-OIL-1', name: 'Sunflower oil 1L', unitPricePaise: 16_800 },
  { omsProductId: 'PRD-MILK', omsSku: 'ML-TON-1', marketplaceSku: 'BK-MILK-1', name: 'Toned milk 1L', unitPricePaise: 5_600 },
  { omsProductId: 'PRD-EGGS', omsSku: 'EG-BRN-12', marketplaceSku: 'BK-EGGS-12', name: 'Eggs 12 pack', unitPricePaise: 9_400 },
  { omsProductId: 'PRD-BREAD', omsSku: 'BR-WHT-1', marketplaceSku: 'BK-BREAD-1', name: 'White bread', unitPricePaise: 4_500 },
  { omsProductId: 'PRD-SUGAR', omsSku: 'SG-WHT-1', marketplaceSku: 'BK-SUGAR-1', name: 'Sugar 1kg', unitPricePaise: 4_800 },
  { omsProductId: 'PRD-SALT', omsSku: 'SL-IOD-1', marketplaceSku: 'BK-SALT-1', name: 'Iodised salt 1kg', unitPricePaise: 2_200 },
  { omsProductId: 'PRD-TEA', omsSku: 'TE-MAS-1', marketplaceSku: 'BK-TEA-1', name: 'Masala tea 250g', unitPricePaise: 12_500 },
  { omsProductId: 'PRD-COFFEE', omsSku: 'CF-INS-1', marketplaceSku: 'BK-COFFEE-1', name: 'Instant coffee 100g', unitPricePaise: 18_900 },
  { omsProductId: 'PRD-CURD', omsSku: 'DA-CUR-1', marketplaceSku: 'BK-CURD-1', name: 'Curd 400g', unitPricePaise: 4_000 },
  { omsProductId: 'PRD-DAL', omsSku: 'PN-MOO-1', marketplaceSku: 'BK-DAL-1', name: 'Moong dal 1kg', unitPricePaise: 13_600 },
  { omsProductId: 'PRD-ONION', omsSku: 'ON-RED-1', marketplaceSku: 'BK-ONION-1', name: 'Onion 1kg', unitPricePaise: 3_400 },
  { omsProductId: 'PRD-TOMATO', omsSku: 'TM-HYB-1', marketplaceSku: 'BK-TOMATO-1', name: 'Tomato 1kg', unitPricePaise: 3_800 },
  { omsProductId: 'PRD-POTATO', omsSku: 'BS-POT-1', marketplaceSku: 'BK-POTATO-1', name: 'Potato 1kg', unitPricePaise: 2_900 },
];

export const WAREHOUSES = [
  { marketplaceWarehouseId: 'BLR-WH-1', omsWarehouseId: 'OMS-BLR', name: 'Bengaluru fulfilment centre' },
  { marketplaceWarehouseId: 'DEL-WH-1', omsWarehouseId: 'OMS-DEL', name: 'Delhi fulfilment centre' },
] as const;

export const DEMO_PASSWORD = 'demo-pass';
export const NORTHSTAR_SLUG = 'northstar';
export const OTHER_BRAND_SLUG = 'southwind';
