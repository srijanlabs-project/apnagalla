import 'fake-indexeddb/auto';
import { todayISO } from '@invoice/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { cashDay, closeDay, openDay } from './cashbook';
import { db, type Expense } from './db';
import { dayEndReport } from './dayEndReport';
import { newPurchaseDraft, saveExpense, savePurchase } from './purchases';
import { cancelInvoice, ensureBusinessRecords, newInvoiceDraft, recordPayments, saveInvoice, type Actor } from './repo';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };
const D = todayISO();
const rice = { id: 'l1', name: 'Rice', qty: 2, unit: 'bag', rate: 500_00, rateIncludesTax: false, taxPct: 0 };
const walkIn: { customerId: string | null; name: string; address: object } = { customerId: null, name: 'Walk-in', address: {} };

async function bill(lines = [rice], billTo = walkIn) {
  const d = await newInvoiceDraft(owner);
  return saveInvoice(owner, { ...d, date: D, lines, billTo }, { finalize: true });
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Sharma Kirana');
});

const section = (r: Awaited<ReturnType<typeof dayEndReport>>, heading: string) => r.sections.find((s) => s.heading === heading);

describe('Day-end report', () => {
  it('sums the day: sales, money by mode, counter cash, items, khata, expenses and cancelled bills', async () => {
    const a = await bill(); // ₹1,000 paid in cash
    await recordPayments(owner, a.id, [{ amount: 1_000_00, mode: 'cash' }], { date: D });
    const b = await bill(); // ₹1,000 paid by UPI
    await recordPayments(owner, b.id, [{ amount: 1_000_00, mode: 'upi' }], { date: D });
    await bill([rice], { customerId: 'c1', name: 'Mr Todi', address: {} }); // ₹1,000 on credit
    const x = await bill(); // made, then cancelled
    await cancelInvoice(owner, x.id, 'Wrong item');
    await saveExpense(owner, { id: 'e1', businessId: 'b1', category: 'tea', amount: 50_00, mode: 'cash', date: D } as Expense);
    await closeDay(owner, await cashDay('b1', D), 940_00, 'Counted');

    const r = await dayEndReport('b1', D);
    expect(r.sales).toBe(3_000_00);
    expect(r.bills).toBe(3);

    const modes = section(r, 'Money received by mode')!;
    expect(modes.rows).toEqual([
      ['Cash', 1, 1_000_00],
      ['UPI', 1, 1_000_00],
    ]);
    expect(modes.foot).toEqual([['Total money received', 2, 2_000_00]]);

    const counter = section(r, 'Counter cash')!;
    expect(counter.rows).toEqual([
      ['Opening cash', 0],
      ['Cash in', 1_000_00],
      ['Cash out', -50_00],
      ['Cash in counter (expected)', 950_00],
      ['Cash counted', 940_00],
      ['Difference', -10_00],
    ]);

    const items = section(r, 'Item-wise sales')!;
    expect(items.rows[0]!.slice(0, 4)).toEqual(['Rice', 6, 'bag', 3_000_00]);

    const khata = section(r, 'Khata')!;
    expect(khata.rows).toEqual([['Given on credit', 'Mr Todi', expect.any(String), '', 1_000_00]]);

    expect(section(r, 'Expenses and payments out')!.rows).toEqual([['Tea / snacks', '', 'Cash', 50_00]]);
    expect(section(r, 'Cancelled bills')!.rows).toEqual([[x.number, D, 'Owner', 'Wrong item', 1_000_00]]);

    expect(r.notes[0]).toBe('Counter not opened in the morning: opening cash is taken from the last closing.');
    expect(r.shareText).toContain('cash ₹1,000.00');
  });

  it('a quiet day has only the glance and counter sections', async () => {
    const r = await dayEndReport('b1', D);
    expect(r.sections.map((s) => s.heading)).toEqual(['Day at a glance', 'Counter cash']);
    expect(r.sales).toBe(0);
  });

  it('lists purchases item-wise with quantity, returns to suppliers taken off, then the bills', async () => {
    const sup = { supplierId: 's1', name: 'Agrawal Wholesale' };
    const line = (id: string, name: string, qty: number, rate: number) => ({ id, name, qty, unit: 'kg', rate, rateIncludesTax: false, taxPct: 0 });
    const p = await newPurchaseDraft(owner);
    const bought = await savePurchase(owner, { ...p, date: D, supplier: sup, supplierBillNo: 'AW-1', lines: [line('a', 'Sugar', 50, 40_00), line('b', 'Dal', 20, 130_00)] } as never, { finalize: true });
    // 5 kg of sugar sent back, made from the bill as in the app.
    const back = await newPurchaseDraft(owner, { returnOf: bought });
    await savePurchase(owner, { ...back, date: D, supplierBillNo: 'AW-R1', lines: back.lines.filter((l) => l.name === 'Sugar').map((l) => ({ ...l, qty: 5 })) }, { finalize: true });

    const r = await dayEndReport('b1', D);
    const items = section(r, 'Item-wise purchases')!;
    expect(items.rows).toEqual([
      ['Dal', 'Agrawal Wholesale', 20, 'kg', 2_600_00],
      ['Sugar', 'Agrawal Wholesale', 45, 'kg', 1_800_00],
    ]);
    expect(items.foot).toEqual([['Total', '', null, '', 4_400_00]]);
    expect(section(r, 'Purchase bills')!.rows).toHaveLength(2);
  });

  it('shows a morning count that differs from the last closing beside it', async () => {
    await openDay(owner, D, 0, 500_00);
    const rows = (await dayEndReport('b1', D)).sections.find((s) => s.heading === 'Counter cash')!.rows;
    expect(rows.slice(0, 2)).toEqual([
      ['Opening cash', 0],
      ['Counted in the morning by Owner', 500_00],
    ]);
    await openDay(owner, D, 0, 0);
    expect((await dayEndReport('b1', D)).sections.find((s) => s.heading === 'Counter cash')!.rows[0]).toEqual(['Opening cash (counted by Owner)', 0]);
  });
});
