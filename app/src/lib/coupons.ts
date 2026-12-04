/**
 * R19 shop coupons. Two kinds at launch: generic (one-time or many uses) and personal (one customer
 * with a mobile number, always one use). Online, the server checks and holds a coupon while the bill
 * is made; offline (or no answer in 3 seconds) it is taken and checked again once back online.
 */
import { addDaysISO, todayISO } from '@invoice/shared';
import { api } from './api';
import { db, type Customer, type Invoice, type Offer } from './db';
import { dateIN } from './format';
import { t } from './i18n';
import { checkCoupon, offerRuns } from './offers';
import { newId, putRecord, type Actor } from './repo';

const SAFE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** "ANITA-7KQ2": the first letters of the name and 4 random letters/digits (no 0/O, 1/I). */
export function couponCode(name: string, rand: () => number = Math.random): string {
  const head = name
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 5);
  const tail = Array.from({ length: 4 }, () => SAFE[Math.floor(rand() * SAFE.length)]).join('');
  return `${head || 'CPN'}-${tail}`;
}

export interface PersonalCouponInput {
  kind: 'amount' | 'percent';
  /** Paise for amount; percent for percent. */
  value: number;
  minBill?: number | null;
  days: number;
  name?: string;
}

/** Makes a one-time coupon for one customer (who must have a mobile number). */
export async function givePersonalCoupon(actor: Actor, c: Customer, input: PersonalCouponInput, today = todayISO()): Promise<Offer> {
  if (!c.phone) throw new Error(t('Add the customer’s mobile number first: personal coupons are only for saved customers with a number.'));
  if (!(input.value > 0)) throw new Error(t('Enter the discount'));
  if (input.kind === 'percent' && input.value > 100) throw new Error(t('A discount can’t be more than 100%'));
  const existing = new Set((await db.offers.where('businessId').equals(actor.businessId).toArray()).map((o) => o.code?.toUpperCase()));
  let code = couponCode(c.name);
  while (existing.has(code)) code = couponCode(c.name);
  const offer: Offer = {
    id: newId(),
    businessId: actor.businessId,
    createdAt: '',
    updatedAt: '',
    updatedBy: '',
    name: input.name?.trim() || t('For {name}', { name: c.name }),
    active: true,
    from: today,
    to: addDaysISO(today, Math.max(1, input.days) - 1),
    kind: input.kind,
    amount: input.kind === 'amount' ? input.value : undefined,
    pct: input.kind === 'percent' ? input.value : undefined,
    minBill: input.minBill || null,
    code,
    maxUses: 1,
    customerId: c.id,
  };
  return putRecord('offers', actor, offer);
}

export function couponValueText(o: Offer): string {
  const off = o.kind === 'percent' ? `${o.pct ?? 0}%` : `₹${((o.amount ?? 0) / 100).toLocaleString('en-IN')}`;
  return o.minBill ? t('{off} off on a bill of ₹{min} or more', { off, min: (o.minBill / 100).toLocaleString('en-IN') }) : t('{off} off', { off });
}

/** The WhatsApp message with the coupon. */
export function couponMessage(store: string, c: Pick<Customer, 'name'>, o: Offer): string {
  return [
    t('Namaste {name},', { name: c.name }),
    t('A coupon just for you from {store}: {value}.', { store, value: couponValueText(o) }),
    t('Code: {code}', { code: o.code ?? '' }),
    o.to ? t('Valid till {date}. Show this message at the counter.', { date: dateIN(o.to) }) : t('Show this message at the counter.'),
  ].join('\n');
}

export type CouponState = 'unused' | 'used' | 'expired' | 'off';

/** A customer's personal coupons with what became of each, newest first. */
export async function personalCoupons(businessId: string, customerId: string, today = todayISO()): Promise<{ offer: Offer; state: CouponState; usedOn?: Invoice }[]> {
  const offers = (await db.offers.where('businessId').equals(businessId).toArray()).filter((o) => !o.deleted && o.customerId === customerId);
  if (!offers.length) return [];
  const codes = new Set(offers.map((o) => o.code?.toUpperCase()));
  const bills = await db.invoices.where('billTo.customerId').equals(customerId).filter((i) => !i.deleted && i.status === 'saved' && !!i.coupon && codes.has(i.coupon.toUpperCase())).toArray();
  return offers
    .map((offer) => {
      const usedOn = bills.find((b) => b.coupon!.toUpperCase() === offer.code?.toUpperCase());
      const state: CouponState = usedOn ? 'used' : !offer.active ? 'off' : offer.to && offer.to < today ? 'expired' : 'unused';
      return { offer, state, usedOn };
    })
    .sort((a, b) => (b.offer.from ?? '').localeCompare(a.offer.from ?? ''));
}

/** Unused personal coupons of this customer that run today (shown at billing when the customer is chosen). */
export async function couponsFor(businessId: string, customerId: string | null | undefined, today = todayISO()): Promise<Offer[]> {
  if (!customerId) return [];
  return (await personalCoupons(businessId, customerId, today)).filter((r) => r.state === 'unused' && offerRuns(r.offer, today)).map((r) => r.offer);
}

const PROBLEM: Record<string, () => string> = {
  not_found: () => t('No such coupon'),
  not_running: () => t('This coupon is not on now'),
  used_up: () => t('This coupon has been used up'),
  other_customer: () => t('This coupon is for another customer.'),
  needs_customer: () => t('This coupon is for one customer only. Choose the customer first.'),
};
export const problemText = (p?: string, name?: string): string =>
  p === 'other_customer' && name ? t('This coupon is for {name} only.', { name }) : p === 'needs_customer' && name ? t('This coupon is for {name} only. Choose the customer first.', { name }) : (PROBLEM[p ?? ''] ?? PROBLEM.not_found)();

export type ApplyResult = { ok: true; code: string; check: 'online' | 'offline' } | { ok: false; reason: string };

/**
 * Apply a coupon to a bill: the phone's own check first, then the server's check-and-hold.
 * No answer within 3 seconds (or offline): taken, marked "offline", checked again later.
 */
export async function applyCoupon(input: { businessId: string; code: string; invoiceId: string; customerId?: string | null; date?: string }, hold = api.couponHold): Promise<ApplyResult> {
  const code = input.code.trim().toUpperCase();
  const local = await checkCoupon(input.businessId, code, input.date, input.invoiceId, input.customerId);
  if (!local.ok) return local;
  try {
    const r = await hold(input.businessId, { code, invoiceId: input.invoiceId, customerId: input.customerId ?? null, today: input.date ?? todayISO() }, 3000);
    return r.ok ? { ok: true, code, check: 'online' } : { ok: false, reason: problemText(r.problem, r.customerName) };
  } catch {
    // No internet, no answer in 3 s, or the server could not check: billing never waits on it.
    return { ok: true, code, check: 'offline' };
  }
}

/** The bill dropped its coupon: free the hold (best effort; it lapses in 10 minutes anyway). */
export function releaseCoupon(businessId: string, code: string | null | undefined, invoiceId: string, release = api.couponRelease): void {
  if (code) void release(businessId, code, invoiceId).catch(() => undefined);
}

/**
 * Bills saved with a coupon taken offline: ask the server again. If another bill used it meanwhile,
 * the bill is marked so the owner sees it (nothing is undone; the customer already has the bill).
 */
export async function recheckOfflineCoupons(actor: Actor, hold = api.couponHold, release = api.couponRelease): Promise<number> {
  const bills = await db.invoices.where('businessId').equals(actor.businessId).filter((i) => !i.deleted && i.status === 'saved' && i.couponCheck === 'offline' && !!i.coupon).toArray();
  let problems = 0;
  for (const inv of bills) {
    try {
      const r = await hold(actor.businessId, { code: inv.coupon!, invoiceId: inv.id, customerId: inv.billTo?.customerId ?? null, today: inv.date }, 10_000);
      void release(actor.businessId, inv.coupon!, inv.id).catch(() => undefined);
      if (!r.ok && r.problem !== 'not_running') problems += 1;
      await putRecord('invoices', actor, { ...inv, couponCheck: r.ok || r.problem === 'not_running' ? 'online' : 'problem', couponProblem: r.ok || r.problem === 'not_running' ? null : problemText(r.problem, r.customerName) });
    } catch {
      return problems; // still offline: try again later
    }
  }
  return problems;
}
