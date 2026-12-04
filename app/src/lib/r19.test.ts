import 'fake-indexeddb/auto';
import { addDaysISO } from '@invoice/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCoupon, couponCode, couponsFor, givePersonalCoupon, personalCoupons, recheckOfflineCoupons } from './coupons';
import { ageOn, canMessage, isMinor, makeDay, newConsent, nextDate, occasions, parseDay, parseTags } from './customerProfile';
import { db, type Customer, type DocLine, type Offer } from './db';
import {
  allowedCards,
  collectCard,
  defaultLayout,
  deliveryCard,
  deskLayout,
  estimateCard,
  gstDueDates,
  lapsedCard,
  monthlyDueCard,
  saveDeskLayout,
  salesByDay,
  staffSalesToday,
} from './desktopHome';
import { applyOffers, checkCoupon } from './offers';
import { ensureBusinessRecords, newEstimateDraft, newInvoiceDraft, putRecord, saveEstimate, saveInvoice, type Actor } from './repo';
import { wishAlerts } from './alerts';
import { fillWish, sendWish, WISH_TEMPLATES, wishText, wishesToday, wishSettings } from './wishes';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };
const staff: Actor = { businessId: 'b1', userId: 'u-staff', userName: 'Ravi', role: 'staff', seriesCode: 'A' };
const TODAY = '2026-12-04';
const line = (rate = 10000, qty = 1): DocLine => ({ id: `l${Math.random()}`, name: 'Rice', qty, unit: 'kg', rate, rateIncludesTax: true, taxPct: 0 });

async function bill(date: string, customer: Customer | null, opts: { rate?: number; due?: string; coupon?: string; by?: Actor; deliveryDate?: string } = {}) {
  const by = opts.by ?? owner;
  const d = await newInvoiceDraft(by);
  return saveInvoice(
    by,
    {
      ...d,
      date,
      dueDate: opts.due,
      deliveryDate: opts.deliveryDate ?? null,
      coupon: opts.coupon ?? null,
      billTo: customer ? { customerId: customer.id, name: customer.name, address: {} } : null,
      lines: [line(opts.rate ?? 10000)],
    },
    { finalize: true },
  );
}

async function customer(id: string, name: string, extra: Partial<Customer> = {}): Promise<Customer> {
  return putRecord('customers', owner, { id, name, billingAddress: {}, openingBalance: 0, ...extra } as Customer);
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Test Co');
});

describe('Desktop Home figures', () => {
  it('payments to collect: overdue first, buckets and walk-in bills on their own', async () => {
    const raj = await customer('c1', 'Hotel Raj');
    const gupta = await customer('c2', 'Gupta Sweets');
    await bill('2026-10-20', gupta, { due: '2026-11-04' });
    await bill('2026-11-01', gupta, { due: '2026-11-15' });
    await bill('2026-12-01', raj, { due: '2026-12-07' });
    await bill('2026-12-02', null, { due: '2026-12-30' });
    const c = await collectCard('b1', TODAY);
    expect(c).toMatchObject({ pending: 40000, bills: 4, overdue: 20000, overdueBills: 2, dueThisWeek: 1, notDue: 1 });
    expect(c.rows[0]).toMatchObject({ name: 'Gupta Sweets', bills: 2, oldestDays: 45 });
    expect(c.rows[1]).toMatchObject({ name: 'Hotel Raj', nextDue: '2026-12-07' });
    expect(c.rows[2]!.customerId).toBeNull();
  });

  it('deliveries: late ones first, then the next 3 days; later ones left out', async () => {
    const raj = await customer('c1', 'Hotel Raj');
    const mk = (d: string) => ({ kind: 'invoice' as const, doc: { id: d, number: `INV/${d}`, billTo: { name: raj.name, address: {} }, lines: [line()], totals: { grandTotal: 5000 }, deliveryDate: d } as never });
    const card = deliveryCard([mk('2026-12-03'), mk('2026-12-04'), mk('2026-12-06'), mk('2026-12-07')], TODAY);
    expect(card).toMatchObject({ count: 3, late: 1, value: 15000 });
    expect(card.groups.map((g) => g.key)).toEqual(['late', '2026-12-04', '2026-12-06']);
  });

  it('estimates waiting and this month’s conversion', async () => {
    const raj = await customer('c1', 'Hotel Raj');
    const e1 = await newEstimateDraft(owner);
    await saveEstimate(owner, { ...e1, date: '2026-11-21', billTo: { customerId: raj.id, name: raj.name, address: {} }, lines: [line(148000)] }, { finalize: true });
    const e2 = await newEstimateDraft(owner);
    const saved = await saveEstimate(owner, { ...e2, date: '2026-12-02', lines: [line(5000)] }, { finalize: true });
    await putRecord('estimates', owner, { ...saved, status: 'accepted' });
    const c = await estimateCard('b1', TODAY);
    expect(c.count).toBe(1);
    expect(c.rows[0]).toMatchObject({ name: 'Hotel Raj', days: 13, value: 148000 });
    expect(c).toMatchObject({ monthMade: 1, monthWon: 1 });
  });

  it('GST return dates: last month’s GSTR-1 by the 11th, GSTR-3B by the 20th', () => {
    expect(gstDueDates('2026-12-04')).toEqual([
      { name: 'GSTR-1', forMonth: '2026-11', due: '2026-12-11', daysLeft: 7 },
      { name: 'GSTR-3B', forMonth: '2026-11', due: '2026-12-20', daysLeft: 16 },
    ]);
    // After the 11th, GSTR-1 moves to next month (for this month); across the year end too.
    expect(gstDueDates('2026-12-15')[0]).toMatchObject({ forMonth: '2026-12', due: '2027-01-11' });
    expect(gstDueDates('2026-12-15')[1]).toMatchObject({ forMonth: '2026-11', due: '2026-12-20' });
  });

  it('regulars who stopped coming, and monthly lists due', async () => {
    const mehta = await customer('c1', 'Mehta Caterers', { monthlyList: [{ name: 'Rice', qty: 10, unit: 'kg' }] });
    for (const d of ['2026-09-01', '2026-09-08', '2026-09-15', '2026-09-22', '2026-10-01']) await bill(d, mehta);
    const fresh = await customer('c2', 'Still Coming');
    for (const d of ['2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01']) await bill(d, fresh);
    const lapsed = await lapsedCard('b1', TODAY);
    expect(lapsed.map((r) => r.customer.name)).toEqual(['Mehta Caterers']);
    expect(lapsed[0]).toMatchObject({ every: 8, last: '2026-10-01' });
    // Last bill 1 Oct → the list was due 31 Oct: more than 15 days late, so not "this week".
    expect(await monthlyDueCard('b1', TODAY)).toEqual([]);
    await bill('2026-11-06', mehta);
    expect((await monthlyDueCard('b1', TODAY))[0]).toMatchObject({ due: '2026-12-06', items: 1 });
  });

  it('sales by day and staff sales today', async () => {
    await bill(TODAY, null, { rate: 30000 });
    await bill(TODAY, null, { rate: 10000, by: staff });
    await bill('2026-12-01', null);
    const days = await salesByDay('b1', 7, TODAY);
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toEqual({ date: TODAY, total: 40000 });
    expect(days.find((d) => d.date === '2026-12-01')!.total).toBe(10000);
    expect(await staffSalesToday('b1', TODAY)).toEqual([
      { name: 'Owner', bills: 1, amount: 30000 },
      { name: 'Ravi', bills: 1, amount: 10000 },
    ]);
  });

  it('Customise Home: saved per login; staff without cost access never get cost or owner cards', async () => {
    const def = defaultLayout();
    expect(def.hidden).toEqual(['cheques', 'jobs', 'staff', 'hours', 'target']);
    expect(allowedCards(def, { isOwner: false, seeCost: false })).not.toEqual(expect.arrayContaining(['gst']));
    const staffCards = allowedCards(def, { isOwner: false, seeCost: false });
    for (const k of ['gst', 'dead', 'suppliers', 'staff', 'target']) expect(staffCards).not.toContain(k);
    expect(allowedCards(def, { isOwner: true, seeCost: true })).toContain('target');
    await saveDeskLayout('u1', { order: ['recent', 'collect'], hidden: [] });
    const back = await deskLayout('u1');
    expect(back.order.slice(0, 2)).toEqual(['recent', 'collect']);
    expect(back.order).toContain('wishes'); // cards added later still appear
    expect(back.hidden).toContain('target'); // and optional ones stay off
    expect((await deskLayout('u2')).order[0]).toBe('wishes');
  });
});

describe('Customer profile', () => {
  it('days with or without a year, next date, age and minors', () => {
    expect(parseDay('03-12')).toEqual({ year: null, month: 3, day: 12 });
    expect(parseDay('1990-02-30')).toBeNull();
    expect(parseDay('02-29')).not.toBeNull();
    expect(makeDay(31, 4, null)).toBeNull();
    expect(makeDay(5, 1, 1988)).toBe('1988-01-05');
    expect(nextDate('12-04', TODAY)).toBe('2026-12-04');
    expect(nextDate('01-05', TODAY)).toBe('2027-01-05');
    expect(nextDate('02-29', '2027-01-01')).toBe('2027-02-28');
    expect(ageOn('2000-12-05', TODAY)).toBe(25);
    expect(ageOn('2000-12-04', TODAY)).toBe(26);
    expect(isMinor({ birthday: '2010-01-01' }, TODAY)).toBe(true);
    expect(isMinor({ minor: true, birthday: null }, TODAY)).toBe(true);
    expect(parseTags(' veg, regular,veg , ')).toEqual(['veg', 'regular']);
  });

  it('messages only with permission, a mobile number and 18 or over', () => {
    const consent = newConsent(true, false, 'Owner', '2026-12-01T10:00:00Z');
    expect(canMessage({ phone: '+919800000001', consent }, TODAY)).toBe(true);
    expect(canMessage({ phone: '', consent }, TODAY)).toBe(false);
    expect(canMessage({ phone: '+919800000001', consent: null }, TODAY)).toBe(false);
    expect(canMessage({ phone: '+919800000001', consent, birthday: '2012-03-01' }, TODAY)).toBe(false);
    expect(newConsent(false, false, 'Owner')).toBeNull();
  });

  it('occasions today and soon', async () => {
    const a = await customer('c1', 'Anita', { birthday: '1990-12-04' });
    const b = await customer('c2', 'Ravi', { anniversary: '12-06' });
    const list = occasions([a, b], TODAY, 3);
    expect(list.map((o) => [o.customer.name, o.kind, o.inDays, o.age])).toEqual([
      ['Anita', 'birthday', 0, 36],
      ['Ravi', 'anniversary', 2, null],
    ]);
    expect(occasions([a, b], TODAY, 0)).toHaveLength(1);
  });
});

describe('Personal coupons', () => {
  it('codes are readable, one use, only for a customer with a mobile', async () => {
    expect(couponCode('Anita Sharma', () => 0)).toBe('ANITA-AAAA');
    expect(couponCode('१२३', () => 0.99)).toMatch(/^CPN-[A-Z2-9]{4}$/);
    const walkIn = await customer('c0', 'No Phone');
    await expect(givePersonalCoupon(owner, walkIn, { kind: 'amount', value: 5000, days: 7 }, TODAY)).rejects.toThrow(/mobile/);
    const anita = await customer('c1', 'Anita', { phone: '+919800000001' });
    const o = await givePersonalCoupon(owner, anita, { kind: 'amount', value: 10000, minBill: 50000, days: 15 }, TODAY);
    expect(o).toMatchObject({ customerId: 'c1', maxUses: 1, from: TODAY, to: addDaysISO(TODAY, 14), active: true });
  });

  it('works only on that customer’s bill, once; a cancelled bill frees it', async () => {
    const anita = await customer('c1', 'Anita', { phone: '+919800000001' });
    await customer('c2', 'Ravi', { phone: '+919800000002' });
    const o = await givePersonalCoupon(owner, anita, { kind: 'amount', value: 10000, days: 15 }, TODAY);
    expect(await checkCoupon('b1', o.code!, TODAY, 'x')).toMatchObject({ ok: false, reason: expect.stringContaining('Choose the customer') });
    expect(await checkCoupon('b1', o.code!, TODAY, 'x', 'c2')).toMatchObject({ ok: false, reason: expect.stringContaining('Anita') });
    expect((await checkCoupon('b1', o.code!, TODAY, 'x', 'c1')).ok).toBe(true);
    expect(await couponsFor('b1', 'c1', TODAY)).toHaveLength(1);
    const used = await bill(TODAY, anita, { coupon: o.code! });
    expect(await checkCoupon('b1', o.code!, TODAY, 'x', 'c1')).toMatchObject({ ok: false, reason: 'This coupon was already used' });
    expect(await couponsFor('b1', 'c1', TODAY)).toHaveLength(0);
    expect((await personalCoupons('b1', 'c1', TODAY))[0]).toMatchObject({ state: 'used' });
    await putRecord('invoices', owner, { ...used, status: 'cancelled' });
    expect((await checkCoupon('b1', o.code!, TODAY, 'x', 'c1')).ok).toBe(true);
  });

  it('the discount applies only while the bill is for its customer', () => {
    const offer = { id: 'o', businessId: 'b1', name: 'For Anita', active: true, kind: 'amount', amount: 1000, code: 'ANITA-AAAA', customerId: 'c1' } as Offer;
    const lines = [{ ...line(10000), itemId: 'i1' }];
    expect(applyOffers(lines, [offer], new Map(), [], TODAY, 'ANITA-AAAA', true, 'c1')[0]!.discount).toEqual({ type: 'amount', value: 1000 });
    expect(applyOffers(lines, [offer], new Map(), [], TODAY, 'ANITA-AAAA', true, 'c2')[0]!.discount).toBeUndefined();
  });

  it('online: the server’s answer decides; no answer: taken and marked offline, checked later', async () => {
    const anita = await customer('c1', 'Anita', { phone: '+919800000001' });
    const o = await givePersonalCoupon(owner, anita, { kind: 'amount', value: 10000, days: 15 }, TODAY);
    const ok = vi.fn().mockResolvedValue({ ok: true, maxUses: 1, uses: 0 });
    expect(await applyCoupon({ businessId: 'b1', code: o.code!.toLowerCase(), invoiceId: 'i1', customerId: 'c1', date: TODAY }, ok)).toEqual({ ok: true, code: o.code, check: 'online' });
    expect(ok).toHaveBeenCalledWith('b1', { code: o.code, invoiceId: 'i1', customerId: 'c1', today: TODAY }, 3000);
    const taken = vi.fn().mockResolvedValue({ ok: false, problem: 'used_up', maxUses: 1, uses: 1 });
    expect(await applyCoupon({ businessId: 'b1', code: o.code!, invoiceId: 'i2', customerId: 'c1', date: TODAY }, taken)).toEqual({ ok: false, reason: 'This coupon has been used up' });
    const down = vi.fn().mockRejectedValue(new Error('timeout'));
    expect(await applyCoupon({ businessId: 'b1', code: o.code!, invoiceId: 'i3', customerId: 'c1', date: TODAY }, down)).toMatchObject({ ok: true, check: 'offline' });
    // The phone's own check comes first: no server call for the wrong customer.
    const never = vi.fn();
    expect((await applyCoupon({ businessId: 'b1', code: o.code!, invoiceId: 'i4', customerId: 'c9', date: TODAY }, never)).ok).toBe(false);
    expect(never).not.toHaveBeenCalled();

    // Two bills made offline with the same coupon: the re-check marks the second.
    const b1 = await bill(TODAY, anita, { coupon: o.code! });
    await putRecord('invoices', owner, { ...b1, couponCheck: 'offline' });
    const release = vi.fn().mockResolvedValue({ ok: true });
    expect(await recheckOfflineCoupons(owner, vi.fn().mockResolvedValue({ ok: false, problem: 'used_up', maxUses: 1, uses: 1 }), release)).toBe(1);
    expect(await db.invoices.get(b1.id)).toMatchObject({ couponCheck: 'problem', couponProblem: 'This coupon has been used up' });
    await putRecord('invoices', owner, { ...(await db.invoices.get(b1.id))!, couponCheck: 'offline' });
    expect(await recheckOfflineCoupons(owner, vi.fn().mockResolvedValue({ ok: true, maxUses: 1, uses: 0 }), release)).toBe(0);
    expect((await db.invoices.get(b1.id))!.couponCheck).toBe('online');
  });
});

describe('Birthday and anniversary wishes', () => {
  it('lists only customers who agreed (never under 18), sends once a year with a coupon', async () => {
    const consent = newConsent(true, false, 'Owner', '2026-01-01T00:00:00Z');
    await customer('c1', 'Anita Sharma', { phone: '+919800000001', birthday: '1990-12-04', consent });
    await customer('c2', 'No Consent', { phone: '+919800000002', birthday: '12-04' });
    await customer('c3', 'Young One', { phone: '+919800000003', birthday: '2012-12-04', consent });
    await customer('c4', 'Wed Pair', { phone: '+919800000004', anniversary: '12-04', consent });
    const s = await db.settings.get('b1');
    const settings = { ...s!, wishes: { on: true, mode: 'tap' as const, coupon: { kind: 'amount' as const, value: 5000, days: 7 } } };
    const today = await wishesToday('b1', TODAY);
    expect(today.rows.map((r) => [r.customer.name, r.kind])).toEqual([
      ['Anita Sharma', 'birthday'],
      ['Wed Pair', 'anniversary'],
    ]);
    expect(today.noPermission).toBe(2);
    const open = vi.fn();
    const coupon = await sendWish(owner, settings, 'Test Co', today.rows[0]!, TODAY, open);
    expect(coupon).toMatchObject({ customerId: 'c1', maxUses: 1, amount: 5000 });
    expect(open).toHaveBeenCalledWith('+919800000001', expect.stringContaining('Happy birthday, Anita!'));
    expect(open.mock.calls[0]![1]).toContain(coupon!.code!);
    expect((await wishesToday('b1', TODAY)).rows[0]!.sent).toBe(true);
    // Next year it is due again.
    expect((await wishesToday('b1', '2027-12-04')).rows[0]!.sent).toBe(false);
  });

  it('own message with {name} and {store}; staff send without making coupons', async () => {
    const s = wishSettings({ wishes: { on: true, mode: 'tap', anniversaryText: 'Congrats {name} from {store}!' } });
    expect(wishText(s, 'Test Co', { kind: 'anniversary', customer: { name: 'Ravi Kumar' } as Customer })).toBe('Congrats Ravi from Test Co!');
    const consent = newConsent(true, false, 'Owner');
    await customer('c1', 'Anita', { phone: '+919800000001', birthday: '12-04', consent });
    const row = (await wishesToday('b1', TODAY)).rows[0]!;
    const open = vi.fn();
    expect(await sendWish(staff, { wishes: { on: true, mode: 'tap', coupon: { kind: 'amount', value: 5000, days: 7 } } }, 'Test Co', row, TODAY, open)).toBeNull();
    expect(open).toHaveBeenCalledOnce();
  });
});

describe('Ready wish messages and the morning notification', () => {
  it('every ready message uses the name; {name} is the first name, {store} the store', () => {
    expect(WISH_TEMPLATES.filter((x) => x.kind === 'birthday').length).toBeGreaterThanOrEqual(3);
    expect(WISH_TEMPLATES.filter((x) => x.kind === 'anniversary').length).toBeGreaterThanOrEqual(3);
    expect(new Set(WISH_TEMPLATES.map((x) => x.id)).size).toBe(WISH_TEMPLATES.length);
    for (const x of WISH_TEMPLATES) {
      expect(x.text).toContain('{name}');
      expect(fillWish(x.text, 'Priya Sharma', 'Test Co')).not.toMatch(/\{name\}|\{store\}|Sharma/);
    }
    expect(fillWish('Hi {name}, {name}! – {store}', '  Priya   Sharma ', 'Test Co')).toBe('Hi Priya, Priya! – Test Co');
    // A picked ready message becomes the text for every customer.
    const s = wishSettings({ wishes: { on: true, mode: 'auto', birthdayText: WISH_TEMPLATES.find((x) => x.id === 'b-hinglish')!.text } });
    expect(s.time).toBe('09:00');
    expect(wishText(s, 'Test Co', { kind: 'birthday', customer: { name: 'Ravi Kumar' } as Customer })).toBe('Janamdin ki dher saari shubhkamnayein, Ravi ji! 🎂 Aapka saal khushiyon se bhara rahe. – Test Co');
  });

  it('automatic: the owner gets one notification on each of the next mornings that has wishes to send', async () => {
    const consent = newConsent(true, false, 'Owner', '2026-01-01T00:00:00Z');
    await customer('c1', 'Anita Sharma', { phone: '+919800000001', birthday: '1990-12-04', consent });
    await customer('c2', 'Wed Pair', { phone: '+919800000002', anniversary: '12-04', consent });
    await customer('c3', 'Later One', { phone: '+919800000003', birthday: '12-07', consent });
    await customer('c4', 'No Consent', { phone: '+919800000004', birthday: '12-05' });
    await customer('c5', 'Young One', { phone: '+919800000005', birthday: '2012-12-06', consent });
    const now = new Date(2026, 11, 4, 7, 0); // 7 am, before the 8:30 notification
    const set = async (wishes: object) => db.settings.update('b1', { wishes } as never);

    await set({ on: true, mode: 'tap' });
    expect(await wishAlerts(owner, 'Test Co', now)).toEqual([]);
    await set({ on: false, mode: 'auto' });
    expect(await wishAlerts(owner, 'Test Co', now)).toEqual([]);

    await set({ on: true, mode: 'auto', time: '08:30' });
    expect(await wishAlerts(staff, 'Test Co', now)).toEqual([]);
    const alerts = await wishAlerts(owner, 'Test Co', now);
    expect(alerts.map((a) => [a.id, a.at.getDate(), a.at.getHours(), a.at.getMinutes()])).toEqual([
      [120, 4, 8, 30],
      [123, 7, 8, 30],
    ]);
    expect(alerts[0]!.title).toBe('Test Co: 2 wishes to send today');
    expect(alerts[0]!.body).toContain('Anita Sharma (birthday), Wed Pair (anniversary)');
    expect(alerts[1]!.title).toBe('Test Co: 1 wish to send today');

    // Sent today already: no notification for it; after 8:30 the plan starts tomorrow.
    const row = (await wishesToday('b1', TODAY)).rows[0]!;
    await sendWish(owner, (await db.settings.get('b1'))!, 'Test Co', row, TODAY, vi.fn());
    expect((await wishAlerts(owner, 'Test Co', now))[0]!.title).toBe('Test Co: 1 wish to send today');
    expect((await wishAlerts(owner, 'Test Co', new Date(2026, 11, 4, 10, 0))).map((a) => a.at.getDate())).toEqual([7]);
  });
});
