import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { splitQty } from '../screens/sale/ItemSearch';
import { ageing } from './ageing';
import { isLockedBackup, lockBackup, makeBackup, unlockBackup } from './backup';
import { db, type Item } from './db';
import { orderQuick } from './quickItems';
import { ensureBusinessRecords, newInvoiceDraft, putRecord, saveInvoice, type Actor } from './repo';
import { parseUpiText, upiCandidates } from './upiMatch';
import { parseSpokenOrder } from './voice';
import { crc32, makeZip } from './zip';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };

async function creditBill(date: string, rupees: number, customerId = 'c1') {
  const d = await newInvoiceDraft(owner);
  return saveInvoice(owner, { ...d, date, billTo: { customerId, name: 'Hotel Raj', address: {} }, lines: [{ id: 'l', name: 'Rice', qty: 1, unit: 'kg', rate: rupees * 100, rateIncludesTax: true, taxPct: 0 }] }, { finalize: true });
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Test Co');
  await putRecord('customers', owner, { id: 'c1', name: 'Hotel Raj', billingAddress: {}, openingBalance: 0 } as never);
});

describe('R12 quick buttons', () => {
  it('puts favourites first, then top sellers, then A–Z', () => {
    const it = (id: string, name: string, pinned?: boolean) => ({ id, name, pinned }) as Item;
    const list = orderQuick([it('a', 'Apple'), it('b', 'Bread'), it('c', 'Cola', true), it('d', 'Dal')], new Map([['d', 5], ['b', 2]]));
    expect(list.map((i) => i.id)).toEqual(['c', 'd', 'b', 'a']);
  });
});

describe('R13 keyboard and voice billing', () => {
  it('reads a quantity before the item', () => {
    expect(splitQty('3*rice')).toEqual({ qty: 3, text: 'rice' });
    expect(splitQty('2.5 x sugar')).toEqual({ qty: 2.5, text: 'sugar' });
    expect(splitQty('rice')).toBeNull();
  });
  it('reads a spoken order in Hindi or English', () => {
    expect(parseSpokenOrder('do kilo cheeni, ek packet maggi aur 3 sabun')).toEqual([
      { name: 'cheeni', qty: 2, unit: 'kg' },
      { name: 'maggi', qty: 1, unit: 'pcs' },
      { name: 'sabun', qty: 3, unit: '' },
    ]);
    expect(parseSpokenOrder('250 gram jeera')).toEqual([{ name: 'jeera', qty: 0.25, unit: 'kg' }]);
    expect(parseSpokenOrder('आधा किलो चीनी')).toEqual([{ name: 'चीनी', qty: 0.5, unit: 'kg' }]);
  });
});

describe('R13 UPI auto-match', () => {
  it('reads amount, payer and reference from a UPI message', () => {
    expect(parseUpiText('Received ₹1,250.00 from RAJESH KUMAR on PhonePe. UPI Ref No 412345678901')).toEqual({ amount: 125000, payer: 'RAJESH KUMAR', reference: '412345678901' });
    expect(parseUpiText('Rs. 300 credited to your account')?.amount).toBe(30000);
    expect(parseUpiText('hello')).toBeNull();
  });
  it('finds the open bill of the same amount', async () => {
    const inv = await creditBill('2026-12-04', 450);
    const found = await upiCandidates('b1', { amount: 45000, payer: 'Raj', reference: null }, Date.parse('2026-12-04T15:00:00'));
    expect(found[0]).toMatchObject({ kind: 'bill' });
    expect(found[0]!.kind === 'bill' && found[0]!.invoice.id).toBe(inv.id);
  });
});

describe('R13 ageing', () => {
  it('puts unpaid bills in 0–30 / 31–60 / 61–90 / 90+', async () => {
    await creditBill('2026-12-01', 100);
    await creditBill('2026-10-20', 200);
    await creditBill('2026-07-01', 300);
    const [row] = await ageing('b1', '2026-12-05');
    expect(row!.buckets).toEqual([10000, 20000, 0, 30000]);
    expect(row!.total).toBe(60000);
  });
});

describe('R13 files', () => {
  it('makes a zip with the right CRC', async () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
    const z = new Uint8Array(await (await makeZip([{ name: 'a.txt', data: 'hello' }])).arrayBuffer());
    expect([z[0], z[1], z[2], z[3]]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });
  it('locks a backup with a password', async () => {
    const b = await makeBackup('b1', 'Test Co');
    const text = await lockBackup(b, 'secret123');
    expect(isLockedBackup(text)).toBe(true);
    expect(text).not.toContain('"tables"');
    expect((await unlockBackup(text, 'secret123')).businessId).toBe('b1');
    await expect(unlockBackup(text, 'wrong-pass')).rejects.toThrow(/wrong password/i);
  });
});
