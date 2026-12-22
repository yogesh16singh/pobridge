import { describe, expect, it } from 'vitest';
import { assertTransition, canTransition, InvalidTransitionError } from './stateMachine';
import { externalReferenceFor, idempotencyKeyFor } from './references';

describe('purchase order state machine', () => {
  it('allows the happy path and rejects a skip from discovered to synced', () => {
    expect(canTransition('DISCOVERED', 'VALIDATING')).toBe(true);
    expect(canTransition('VALIDATING', 'READY_TO_SYNC')).toBe(true);
    expect(canTransition('READY_TO_SYNC', 'SYNCING')).toBe(true);
    expect(canTransition('SYNCING', 'SYNCED')).toBe(true);
    expect(canTransition('SYNCED', 'RECONCILED')).toBe(true);
    expect(canTransition('DISCOVERED', 'SYNCED')).toBe(false);
    expect(() => assertTransition('DISCOVERED', 'SYNCED')).toThrow(InvalidTransitionError);
  });

  it('keeps the same state idempotent', () => {
    expect(canTransition('MANUAL_REVIEW', 'MANUAL_REVIEW')).toBe(true);
  });
});

describe('business references', () => {
  it('scopes the OMS reference by brand and keeps operation keys distinct', () => {
    expect(externalReferenceFor('brand-1', 'PO-1')).toBe('blinkit:brand-1:PO-1');
    expect(idempotencyKeyFor('CREATE', 'po', 1)).not.toBe(idempotencyKeyFor('AMEND', 'po', 1));
    expect(idempotencyKeyFor('CREATE', 'po', 1)).toBe('oms:CREATE:po:1');
  });
});
