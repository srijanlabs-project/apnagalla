import 'fake-indexeddb/auto';
import { amountInWordsIn, LANGS } from '@invoice/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { importAggregator, readAggregatorRows, toISODate } from './aggregators';
import { askQuestion } from './ask';
import { matchStatement, readStatement } from './bankRecon';
import { db, type Customer } from './db';
import { DESIGN_PRESETS } from './designPresets';
import { receivables } from './khata';
import { DRAWER_KICK } from './printer';
import { billRation, saveRationFromLastBill } from './ration';
import { dueRepeatBills, makeRepeatBill, setRepeat } from './repeatBills';
import { staffTarget } from './reports';
import { ensureBusinessRecords, newInvoiceDraft, putRecord, saveInvoice, type Actor } from './repo';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };

async function bill(date: string, rupees: number, customerId = 'c1') {
  const d = await newInvoiceDraft(owner);
  return saveInvoice(owner, { ...d, date, billTo: { customerId, name: 'Hotel Raj', address: {} }, lines: [{ id: 'l', name: 'Rice', qty: 2, unit: 'kg', rate: rupees * 100, rateIncludesTax: true, taxPct: 0 }] }, { finalize: true });
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Test Co');
  await putRecord('customers', owner, { id: 'c1', name: 'Hotel Raj', billingAddress: {}, openingBalance: 0 } as never);
});

describe('R14 languages', () => {
  it('has the five new languages, with amount in words falling back to English', () => {
    expect(LANGS).toEqual(expect.arrayContaining(['mr', 'bn', 'ta', 'te', 'kn']));
    expect(amountInWordsIn(12_300, 'ta')).toMatch(/Rupees/);
    expect(amountInWordsIn(12_300, 'hi')).toMatch(/रुपये/);
  });
});

describe('R14 ask in plain words', () => {
  it('maps Hindi and English questions to a report and period', () => {
    expect(askQuestion('aaj kitni bikri hui')).toEqual({ report: 'sales', preset: 'today' });
    expect(askQuestion('last month profit?')).toEqual({ report: 'profit', preset: 'lastMonth' });
    expect(askQuestion('kis ka udhaar baaki hai')).toEqual({ report: 'receivables', preset: null });
    expect(askQuestion('कौन सा माल खत्म हो रहा है')?.report).toBe('lowStock');
    expect(askQuestion('hello there')).toBeNull();
  });
});

describe('R14 repeat bills and ration lists', () => {
  it('makes each month’s bill once', async () => {
    const first = await bill('2026-09-05', 500);
    await setRepeat(owner, first, 'month');
    const pattern = (await db.invoices.get(first.id))!;
    const due = await dueRepeatBills('b1', '2026-11-20');
    expect(due[0]!.due).toEqual(['2026-10-05', '2026-11-05']);
    await makeRepeatBill(owner, pattern, '2026-10-05');
    expect((await dueRepeatBills('b1', '2026-11-20'))[0]!.due).toEqual(['2026-11-05']);
  });
  it('saves the last bill as the monthly list and bills it again', async () => {
    await bill('2026-11-01', 60);
    const c = (await db.customers.get('c1')) as Customer;
    expect(await saveRationFromLastBill(owner, c)).toBe(1);
    const again = await billRation(owner, (await db.customers.get('c1'))!);
    expect(again.lines[0]!.qty).toBe(2);
    expect(again.status).toBe('draft');
  });
  it('has a bill design for each kind of shop', () => {
    expect(DESIGN_PRESETS.length).toBeGreaterThanOrEqual(7);
  });
});

describe('R15 counter and staff', () => {
  it('kicks the cash drawer with ESC p', () => {
    expect([...DRAWER_KICK]).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  });
  it('scales a monthly target to the period', () => {
    expect(staffTarget(30_000_00, 30)).toBe(30_000_00);
    expect(staffTarget(30_000_00, 7)).toBe(7_000_00);
    expect(staffTarget(30_000_00, 365)).toBe(365_000_00);
  });
  it('turns an enquiry into a customer on the first bill', async () => {
    await putRecord('customers', owner, { id: 'c2', name: 'New Lead', billingAddress: {}, openingBalance: 0, stage: 'lead', followUp: '2026-12-01' } as never);
    await bill('2026-12-02', 100, 'c2');
    const c = await db.customers.get('c2');
    expect(c?.stage).toBeNull();
    expect(c?.followUp).toBeNull();
  });
});

describe('R15 Swiggy / Zomato import', () => {
  const rows = [
    ['Swiggy order report'],
    ['Order ID', 'Order Date', 'Item Total', 'Commission', 'Payment Gateway Fee', 'Net Payout'],
    ['A1', '01/12/2026 20:10', '500', '100', '10', '390'],
    ['A2', '01/12/2026 21:00', '300', '60', '6', '234'],
    ['A3', '2026-12-02', 200, 40, 4, 156],
    ['', '', '', '', '', ''],
  ];
  it('adds up each day', () => {
    const r = readAggregatorRows(rows);
    if ('error' in r) throw new Error(r.error);
    expect(r.days).toEqual([
      { date: '2026-12-01', orders: 2, gross: 800_00, cut: 176_00 },
      { date: '2026-12-02', orders: 1, gross: 200_00, cut: 44_00 },
    ]);
    expect(toISODate(46357)).toBe('2026-12-01');
  });
  it('makes day bills on khata, nets the cut, and skips days already in', async () => {
    const r = readAggregatorRows(rows);
    if ('error' in r) throw new Error(r.error);
    expect(await importAggregator(owner, 'Swiggy', r.days)).toEqual({ bills: 2, skipped: 0 });
    expect(await importAggregator(owner, 'Swiggy', r.days)).toEqual({ bills: 0, skipped: 2 });
    const swiggy = (await receivables('b1')).find((x) => x.customer.name === 'Swiggy');
    expect(swiggy?.balance).toBe(1000_00 - 220_00);
    expect((await db.expenses.toArray()).reduce((a, e) => a + e.amount, 0)).toBe(220_00);
  });
});

describe('R15 bank statement match', () => {
  it('reads debit / credit columns and matches within 3 days', () => {
    const lines = readStatement([
      ['Txn Date', 'Narration', 'Withdrawal Amt', 'Deposit Amt', 'Balance'],
      ['02/12/2026', 'UPI/RAJ', '', '1,500.00', '9000'],
      ['03/12/2026', 'NEFT RENT', '8,000.00', '', '1000'],
      ['05/12/2026', 'BANK CHARGES', '59.00', '', '941'],
    ]);
    if ('error' in lines) throw new Error(lines.error);
    expect(lines.map((l) => l.amount)).toEqual([1500_00, -8000_00, -59_00]);
    const r = matchStatement(lines, [
      { date: '2026-12-01', label: 'Raj', amount: 1500_00, balance: 0 },
      { date: '2026-12-03', label: 'Rent', amount: -8000_00, balance: 0 },
      { date: '2026-12-04', label: 'Cheque 123', amount: 2000_00, balance: 0 },
    ]);
    expect(r.matched).toHaveLength(2);
    expect(r.onlyInBank.map((l) => l.narration)).toEqual(['BANK CHARGES']);
    expect(r.onlyInApp.map((l) => l.label)).toEqual(['Cheque 123']);
  });
});

describe('R16 voice billing is opt-in', () => {
  it('is off until the shop turns it on', async () => {
    const { extraOn } = await import('./shopExtras');
    const s = (await db.settings.get('b1'))!;
    expect(extraOn(s, 'voice')).toBe(false);
    expect(extraOn({ ...s, extras: { ...s.extras, voice: true } }, 'voice')).toBe(true);
  });
});
