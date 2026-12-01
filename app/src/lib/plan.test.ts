import 'fake-indexeddb/auto';
import { PLAN_FEATURES, type BillingStatusDto } from '@invoice/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { ownerMoney } from './books';
import { db, type Customer, type Item } from './db';
import { PlanLimitError, keepPlan, planNow, planWatermark } from './plan';
import { ensureBusinessRecords, newId, newEstimateDraft, newInvoiceDraft, putRecord, saveEstimate, saveInvoice, settingsOf, type Actor } from './repo';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };
const staff: Actor = { businessId: 'b1', userId: 'u-staff', userName: 'Staff', role: 'staff' };
const DAY = 86_400_000;

const FREE = { planId: 'free', planName: 'Free', limits: { billsPerMonth: 1, items: 50, customers: 25, staff: 0, features: [], watermark: true }, features: [] };
function status(p: Partial<BillingStatusDto>): BillingStatusDto {
  return {
    planId: 'pro',
    planName: 'Dukan Pro',
    state: 'trial',
    until: new Date(Date.now() + 10 * DAY).toISOString(),
    daysLeft: 10,
    limits: { billsTotal: 2, items: 2, customers: 25, features: 'all', watermark: true },
    features: [...PLAN_FEATURES],
    billsUsed: 0,
    enforced: true,
    referralCode: 'AG000000',
    canPay: false,
    serverTime: new Date().toISOString(),
    graceDays: 7,
    after: FREE,
    ...p,
  };
}

async function bill(actor: Actor = owner, extra: Record<string, unknown> = {}) {
  const d = await newInvoiceDraft(actor);
  return saveInvoice(actor, { ...d, ...extra, lines: [{ id: newId(), name: 'Rice', qty: 1, unit: 'pcs', rate: 100_00, rateIncludesTax: false, taxPct: 0 }] }, { finalize: true });
}
const item = (name: string, extra: Partial<Item> = {}) => putRecord('items', owner, { id: newId(), name, rate: 10_00, unit: 'pcs', taxPct: 0, ...extra } as Item);

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Plan Test Shop');
});

describe('Plans on the phone', () => {
  it('with no plan known, or limits off, nothing is stopped', async () => {
    for (let i = 0; i < 3; i++) await bill();
    await keepPlan('b1', status({ enforced: false }));
    await bill();
    expect(await db.invoices.count()).toBe(4);
    expect(await planWatermark('b1')).toBe(false);
  });

  it('the trial stops at its bills, then the Free plan’s month applies; sample bills never count', async () => {
    await keepPlan('b1', status({}));
    await bill();
    await bill(owner, { sample: true });
    await bill();
    // 2 trial bills used: now on Free (1 a month), already used up by this month's bills.
    await expect(bill()).rejects.toBeInstanceOf(PlanLimitError);
    await bill(owner, { sample: true });
    expect(await planWatermark('b1')).toBe(true);
  });

  it('items and customers stop at the limit; sample ones and edits never do', async () => {
    await keepPlan('b1', status({ limits: { billsTotal: 100, items: 2, customers: 1, features: 'all' } }));
    const a = await item('A');
    await item('B');
    await item('Sample', { sample: true });
    await expect(item('C')).rejects.toBeInstanceOf(PlanLimitError);
    await putRecord('items', owner, { ...a, rate: 20_00 });
    await putRecord('customers', owner, { id: newId(), name: 'Ramesh', billingAddress: {}, openingBalance: 0 } as Customer);
    await expect(putRecord('customers', owner, { id: newId(), name: 'Suresh', billingAddress: {}, openingBalance: 0 } as Customer)).rejects.toBeInstanceOf(PlanLimitError);
  });

  it('features a plan leaves out: new entries stop, what is already there stays editable', async () => {
    await keepPlan('b1', status({ state: 'active', planId: 'dukan', planName: 'Dukan', limits: { features: ['orders', 'jobs', 'onlineStore'] }, features: ['orders', 'jobs', 'onlineStore'] }));
    // Dukan: sales orders yes; books, customer prices, Pro settings no.
    const so = await newEstimateDraft(owner);
    await saveEstimate(owner, { ...so, order: true, lines: [{ id: newId(), name: 'Rice', qty: 1, unit: 'pcs', rate: 100_00, rateIncludesTax: false, taxPct: 0 }] }, { finalize: true });
    await expect(putRecord('ledgers', owner, { id: newId(), name: 'Rent' } as never)).rejects.toThrow(/Dukan Pro/);
    await ownerMoney(owner, 'drawings', 100_00, 'cash', '2026-12-01'); // day-end take-out works on every plan
    const c = await putRecord('customers', owner, { id: newId(), name: 'Hotel Raj', billingAddress: {}, openingBalance: 0 } as Customer);
    await expect(putRecord('customers', owner, { ...c, itemPrices: { x: 10_00 } } as Customer)).rejects.toBeInstanceOf(PlanLimitError);
    const s = await settingsOf('b1');
    await expect(putRecord('settings', owner, { ...s, lockBillsAfterDays: 3 })).rejects.toBeInstanceOf(PlanLimitError);
    await putRecord('settings', owner, { ...s, onlineStore: { enabled: true, slug: 'plan-test' } });

    // Free: no sales orders, no online store; a store that had it on keeps saving other settings.
    await keepPlan('b1', status({ state: 'free', planId: 'free', limits: FREE.limits, features: [], after: null, until: null }));
    const so2 = await newEstimateDraft(owner);
    await expect(saveEstimate(owner, { ...so2, order: true, lines: [] }, { finalize: false })).rejects.toBeInstanceOf(PlanLimitError);
    await putRecord('settings', owner, { ...(await settingsOf('b1')), defaultNotes: 'Thank you' });
  });

  it('a paused staff login can’t save; the owner can', async () => {
    await keepPlan('b1', status({ state: 'active', limits: { features: 'all' }, staffPaused: true }));
    await expect(putRecord('customers', staff, { id: newId(), name: 'X', billingAddress: {}, openingBalance: 0 } as Customer)).rejects.toThrow(/paused/);
    await putRecord('customers', owner, { id: newId(), name: 'Y', billingAddress: {}, openingBalance: 0 } as Customer);
  });

  it('offline, a plan that ran out moves on: grace, then Free; a phone clock set back doesn’t help', () => {
    const at = new Date().toISOString();
    const s = status({ state: 'active', planId: 'dukan', until: new Date(Date.now() + DAY).toISOString(), limits: { features: ['orders'] }, features: ['orders'] });
    expect(planNow({ status: s, at }).state).toBe('active');
    expect(planNow({ status: s, at }, Date.now() + 3 * DAY)).toMatchObject({ state: 'grace', features: ['orders'] });
    expect(planNow({ status: s, at }, Date.now() + 10 * DAY)).toMatchObject({ state: 'free', planId: 'free', watermark: true });
    const trial = status({ until: new Date(Date.now() - DAY).toISOString(), serverTime: new Date().toISOString() });
    expect(planNow({ status: trial, at }, Date.now() - 30 * DAY).state).toBe('free');
  });
});
