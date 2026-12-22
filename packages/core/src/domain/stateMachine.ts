export const PO_STATUSES = [
  'DISCOVERED',
  'VALIDATING',
  'NEEDS_APPROVAL',
  'READY_TO_SYNC',
  'SYNCING',
  'SYNCED',
  'RECONCILED',
  'RETRY_PENDING',
  'UNKNOWN_OUTCOME',
  'MANUAL_REVIEW',
  'CANCELLED',
  'REJECTED',
  'SUPERSEDED',
] as const;

export type PoStatus = (typeof PO_STATUSES)[number];

export const PO_TRANSITIONS: Record<PoStatus, readonly PoStatus[]> = {
  DISCOVERED: ['VALIDATING', 'MANUAL_REVIEW', 'CANCELLED', 'SUPERSEDED'],
  VALIDATING: [
    'DISCOVERED',
    'NEEDS_APPROVAL',
    'READY_TO_SYNC',
    'REJECTED',
    'MANUAL_REVIEW',
    'CANCELLED',
    'RETRY_PENDING',
  ],
  NEEDS_APPROVAL: ['DISCOVERED', 'READY_TO_SYNC', 'REJECTED', 'VALIDATING', 'CANCELLED', 'MANUAL_REVIEW'],
  READY_TO_SYNC: [
    'DISCOVERED',
    'SYNCING',
    'VALIDATING',
    'NEEDS_APPROVAL',
    'CANCELLED',
    'MANUAL_REVIEW',
    'RETRY_PENDING',
  ],
  SYNCING: [
    'SYNCED',
    'RETRY_PENDING',
    'UNKNOWN_OUTCOME',
    'MANUAL_REVIEW',
    'CANCELLED',
    'VALIDATING',
    'DISCOVERED',
    'NEEDS_APPROVAL',
    'READY_TO_SYNC',
  ],
  SYNCED: ['DISCOVERED', 'RECONCILED', 'VALIDATING', 'CANCELLED', 'MANUAL_REVIEW', 'READY_TO_SYNC'],
  RECONCILED: ['DISCOVERED', 'VALIDATING', 'CANCELLED', 'MANUAL_REVIEW'],
  RETRY_PENDING: ['DISCOVERED', 'VALIDATING', 'SYNCING', 'MANUAL_REVIEW', 'CANCELLED', 'READY_TO_SYNC'],
  UNKNOWN_OUTCOME: ['SYNCED', 'MANUAL_REVIEW', 'SYNCING', 'RETRY_PENDING', 'VALIDATING', 'DISCOVERED'],
  MANUAL_REVIEW: ['DISCOVERED', 'VALIDATING', 'READY_TO_SYNC', 'REJECTED', 'CANCELLED'],
  CANCELLED: ['DISCOVERED'],
  REJECTED: ['DISCOVERED', 'VALIDATING'],
  SUPERSEDED: [],
};

export class InvalidTransitionError extends Error {
  override readonly name = 'InvalidTransitionError';

  constructor(
    readonly from: PoStatus,
    readonly to: PoStatus,
  ) {
    super(`Cannot move a purchase order from ${from} to ${to}`);
  }
}

export function canTransition(from: PoStatus, to: PoStatus): boolean {
  if (from === to) return true;
  return PO_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: PoStatus, to: PoStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}
