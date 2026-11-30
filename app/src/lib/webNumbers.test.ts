import { describe, expect, it, vi } from 'vitest';

// This file runs as the web app.
vi.mock('./platform', async (orig) => ({ ...(await orig<typeof import('./platform')>()), CLIENT_KIND: 'web' }));
const { codeFor } = await import('./repo');

describe('bill numbers made on the web', () => {
  const perPerson = { numberingMode: 'perPerson' } as never;
  const shared = { numberingMode: 'shared' } as never;
  it('the owner gets W, so the owner phone and browser never give the same number', () => {
    expect(codeFor(perPerson, 'invoice', { seriesCode: '' })).toBe('W');
  });
  it('staff keep their own letter (GST numbers have no room for more)', () => {
    expect(codeFor(perPerson, 'invoice', { seriesCode: 'B' })).toBe('B');
  });
  it('shared series and estimates carry no letter', () => {
    expect(codeFor(shared, 'invoice', { seriesCode: '' })).toBe('');
    expect(codeFor(perPerson, 'estimate', { seriesCode: '' })).toBe('');
  });
});
