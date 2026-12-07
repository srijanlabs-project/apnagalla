import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, type DocLine, type Invoice } from './db';
import { addWithQty, copyLines, customerUsual, needsForm } from './quickAdd';
import { ensureBusinessRecords, putRecord, type Actor } from './repo';

const owner: Actor = { businessId: 'b1', userId: 'u1', userName: 'Owner', role: 'owner' };
const line = (id: string, itemId: string | null, qty: number, rate = 1000): DocLine => ({ id, itemId, name: itemId ?? 'Loose', qty, unit: 'pcs', rate, rateIncludesTax: true, taxPct: 0, discount: null });
const inv = (id: string, date: string, lines: DocLine[], status = 'saved') => ({ id, businessId: 'b1', number: id, date, status, billTo: { customerId: 'c1', name: 'Sharma Traders' }, lines }) as unknown as Invoice;

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureBusinessRecords('b1', 'Test store');
});

describe('Quick add', () => {
  it('adds to the same line, or a new one when the price differs', () => {
    let lines = addWithQty([], line('a', 'parle', 1), 12);
    lines = addWithQty(lines, line('b', 'parle', 1), 12);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.qty).toBe(24);
    lines = addWithQty(lines, line('c', 'parle', 1, 900), 1);
    expect(lines).toHaveLength(2);
    expect(needsForm({ pricing: 'sqft' })).toBe(true);
    expect(needsForm({ trackSerial: true })).toBe(true);
    expect(needsForm({ pricing: 'unit' })).toBe(false);
  });

  it('knows what a customer usually buys, and copies the last invoice at today’s price', async () => {
    await putRecord('items', owner, { id: 'parle', name: 'Parle-G', unit: 'pcs', rate: 1000, rateIncludesTax: true, taxPct: 0 });
    await putRecord('items', owner, { id: 'salt', name: 'Salt', unit: 'pcs', rate: 2800, rateIncludesTax: true, taxPct: 0 });
    await db.invoices.bulkPut([
      inv('i1', '2026-11-01', [line('1', 'parle', 24, 900), line('2', 'salt', 2)]),
      inv('i2', '2026-12-01', [line('3', 'parle', 12, 900), line('4', null, 1, 500)]),
      inv('i3', '2026-12-05', [line('5', 'salt', 99)], 'draft'),
      inv('old', '2025-01-01', [line('6', 'salt', 5)]),
    ]);
    const u = await customerUsual('b1', 'c1', '2026-12-08', 'this');
    expect(u.counts.get('parle')).toBe(2);
    expect(u.counts.get('salt')).toBe(1);
    expect(u.last?.id).toBe('i2');
    expect(u.lastQty.get('parle')).toBe(12);
    const out = await copyLines([line('x', 'parle', 1, 1000)], u.last!.lines, 'retail');
    // Parle-G at today's ₹10 joins the line already there; the loose line comes along.
    expect(out.map((l) => [l.itemId, l.qty, l.rate])).toEqual([
      ['parle', 13, 1000],
      [null, 1, 500],
    ]);
  });
});
