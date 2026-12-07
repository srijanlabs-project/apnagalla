import { describe, expect, it } from 'vitest';
import { isWalkInNaming } from '../src/services/sync.js';

describe('Counter keys: naming a walk-in bill after the sale', () => {
  const walkIn = { customerId: null, name: 'Walk-in customer', address: {} };
  it('allows only the name and mobile of a bill that stays walk-in', () => {
    expect(isWalkInNaming(walkIn, { ...walkIn, name: 'Ramesh', phone: '9876543210' })).toBe(true);
    expect(isWalkInNaming(walkIn, { ...walkIn, customerId: 'c1', name: 'Ramesh' })).toBe(false);
    expect(isWalkInNaming({ ...walkIn, customerId: 'c1' }, { ...walkIn, customerId: 'c1', name: 'X' })).toBe(false);
    expect(isWalkInNaming(walkIn, { ...walkIn, name: 'Ramesh', taxId: '27ABCDE1234F1Z5' })).toBe(false);
  });
});
