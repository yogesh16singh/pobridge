export function externalReferenceFor(brandId: string, externalPoId: string): string {
  return `blinkit:${brandId}:${externalPoId}`;
}

export function idempotencyKeyFor(
  operation: 'CREATE' | 'AMEND' | 'CANCEL' | 'LOOKUP',
  purchaseOrderId: string,
  sourceRevision: number,
): string {
  return `oms:${operation}:${purchaseOrderId}:${sourceRevision}`;
}

export function belongsToBrand(externalReference: string, brandId: string): boolean {
  return externalReference.startsWith(`blinkit:${brandId}:`);
}
