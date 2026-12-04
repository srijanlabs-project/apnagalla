import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  DUKAN_FEATURES,
  FAIR_USE_BILLS_A_YEAR,
  PLAN_FEATURES,
  financialYearLabel,
  withGst,
  type BillingStatusDto,
  type PlanDto,
  type PlanFeature,
  type PlanLimits,
  type PlatformInvoiceDto,
} from '@invoice/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { businesses, coupons, memberships, plans, platformPayments, subscriptions, syncRecords } from '../db/schema';
import { badRequest } from '../errors';
import type { PayHow, PayStart } from '@invoice/shared';
import { audit } from '../services/audit';

/**
 * ApnaGalla charging stores. A new store gets a 14-day trial (all features, 100 bills, 50 items,
 * 25 customers), then the Free plan (30 bills a month), unless it pays for Dukan or Dukan Pro for
 * 6, 12 or 36 months (prices before GST). A paid plan that ends has a few days of grace. Dukan Pro
 * covers up to 3 stores of the same owner. Stores made before the launch get a free period from the
 * launch day. Limits apply only when PLANS_ENFORCED is on and PLANS_LAUNCH has come.
 *
 * The server never refuses a bill or a record because of the plan: the phone checks before saving,
 * so a bill made offline is never lost. The server refuses only what is online by nature: billing
 * on the web without the feature, a paused staff login, an invite above the staff limit, and orders
 * on a closed online store.
 */

export interface BillingEnv {
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  PLANS_ENFORCED: boolean;
  /** YYYY-MM-DD: limits start on this day; stores made before it get EXISTING_SHOP_DAYS free. */
  PLANS_LAUNCH?: string;
  EXISTING_SHOP_DAYS: number;
  TRIAL_DAYS: number;
  GRACE_DAYS: number;
  REFERRAL_DISCOUNT_PCT: number;
  APNAGALLA_LEGAL_NAME: string;
  APNAGALLA_GSTIN?: string;
  APNAGALLA_ADDRESS: string;
  APNAGALLA_UPI_ID?: string;
  APNAGALLA_SUPPORT_PHONE?: string;
  PLAN_SAC: string;
  PUBLIC_URL: string;
}

const DAY = 86_400_000;
const GST_PCT = 18;
const IST = 330 * 60_000;

/** The trial of a new store. */
export const TRIAL_LIMITS: PlanLimits = { stores: 1, staff: 1, billsTotal: 100, items: 50, customers: 25, scansPerDay: 30, features: 'all', watermark: true };
/** Stores made before the launch: everything, no counts, until their free period ends. */
export const EXISTING_LIMITS: PlanLimits = { stores: 3, staff: 5, scansPerDay: 100, features: 'all', watermark: false };

/** The plans (prices before GST, paise); the admin page can change them. */
export const SEED: (PlanDto & { sort: number })[] = [
  { id: 'free', name: 'Free', priceMonthly: 0, priceYearly: 0, prices: {}, limits: { stores: 1, staff: 0, billsPerMonth: 30, items: 50, customers: 25, scansPerDay: 5, features: [], watermark: true }, active: true, sort: 0 },
  {
    id: 'dukan',
    name: 'Dukan',
    priceMonthly: 16_667,
    priceYearly: 200_000,
    prices: { '6': 110_000, '12': 200_000, '36': 500_000 },
    limits: { stores: 1, staff: 1, scansPerDay: 30, features: DUKAN_FEATURES, watermark: false },
    active: true,
    sort: 1,
  },
  {
    id: 'pro',
    name: 'Dukan Pro',
    priceMonthly: 20_833,
    priceYearly: 250_000,
    prices: { '6': 140_000, '12': 250_000, '36': 650_000 },
    limits: { stores: 3, staff: 5, scansPerDay: 100, features: 'all', watermark: false },
    active: true,
    sort: 2,
  },
];

/** R14: one more store with Dukan Pro features, for owners past the 3 stores Pro covers. */
export const EXTRA_STORE_PLAN: PlanDto & { sort: number } = { id: 'store', name: 'Extra store', priceMonthly: 0, priceYearly: 0, prices: {}, limits: { stores: 1, staff: 5, scansPerDay: 100, features: 'all', watermark: false }, active: false, sort: 3 };

export const featuresOf = (l: PlanLimits): PlanFeature[] => (l.features === undefined || l.features === 'all' ? [...PLAN_FEATURES] : l.features.filter((f) => (PLAN_FEATURES as readonly string[]).includes(f)));
const isPaidPlan = (p: PlanDto | undefined) => !!p && p.id !== 'free' && (p.priceMonthly > 0 || Object.values(p.prices ?? {}).some((v) => (v ?? 0) > 0));

/** A store's own referral code: other stores enter it to get a discount. */
export const referralCodeOf = (businessId: string) => `AG${businessId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;

function addMonths(from: Date, period: string): Date {
  const end = new Date(from);
  if (period === 'year') end.setFullYear(end.getFullYear() + 1);
  else if (period === 'month') end.setMonth(end.getMonth() + 1);
  else end.setMonth(end.getMonth() + Number(period));
  return end;
}

const periodLabel = (period: string) => (period === 'year' ? '12 months' : period === 'month' ? '1 month' : `${period} months`);

/** A paid AI-credit recharge (R18): platform_payments row with planId 'credits', period = number of credits. */
export type CreditsPaid = (tx: DB, p: { id: string; businessId: string; credits: number; invoiceNo: string; offlineRef: string | null }) => Promise<void>;

export class BillingService {
  private cache = new Map<string, { at: number; value: BillingStatusDto }>();
  /** Set by the app: adds bought AI credits to the owner's account inside the payment's transaction. */
  onCreditsPaid?: CreditsPaid;

  constructor(
    private readonly db: DB,
    private readonly env: BillingEnv,
  ) {}

  /** Limits apply: switched on, and the launch day has come. */
  enforced(now = new Date()): boolean {
    const launch = this.launch();
    return this.env.PLANS_ENFORCED && !!launch && now >= launch;
  }

  private launch(): Date | null {
    const l = this.env.PLANS_LAUNCH;
    return l && /^\d{4}-\d{2}-\d{2}$/.test(l) ? new Date(`${l}T00:00:00+05:30`) : null;
  }

  /** The plans as they first were, and the move from the older Free / Basic / Pro once. */
  async seedPlans(): Promise<void> {
    // R14: "Extra store" (Dukan Pro for a 4th store and more). Off and unpriced until the admin
    // page sets its price and turns it on; then More → Plan offers it.
    const [extra] = await this.db.select({ id: plans.id }).from(plans).where(eq(plans.id, 'store')).limit(1);
    if (!extra) await this.upsertPlan(EXTRA_STORE_PLAN);
    const [dukan] = await this.db.select({ id: plans.id }).from(plans).where(eq(plans.id, 'dukan')).limit(1);
    if (dukan) return;
    for (const p of SEED) await this.upsertPlan(p);
    await this.db.update(plans).set({ active: false }).where(eq(plans.id, 'basic'));
    await this.db.update(subscriptions).set({ planId: 'dukan' }).where(eq(subscriptions.planId, 'basic'));
  }

  async listPlans(all = false): Promise<PlanDto[]> {
    const rows = await this.db.select().from(plans).orderBy(asc(plans.sort));
    return rows
      .filter((p) => all || p.active)
      .map((p) => ({ id: p.id, name: p.name, priceMonthly: p.priceMonthly, priceYearly: p.priceYearly, prices: (p.prices ?? {}) as Record<string, number>, limits: p.limits as PlanLimits, active: p.active }));
  }

  async upsertPlan(p: PlanDto & { sort?: number }): Promise<void> {
    const values = { name: p.name, priceMonthly: p.priceMonthly, priceYearly: p.priceYearly, prices: (p.prices ?? {}) as Record<string, number>, limits: p.limits as Record<string, unknown>, active: p.active };
    await this.db
      .insert(plans)
      .values({ id: p.id, ...values, sort: p.sort ?? 0 })
      .onConflictDoUpdate({ target: plans.id, set: { ...values, ...(p.sort != null ? { sort: p.sort } : {}) } });
    this.cache.clear();
  }

  /** The store's subscription row (made on first look). */
  private async sub(businessId: string) {
    const [row] = await this.db.select().from(subscriptions).where(eq(subscriptions.businessId, businessId)).limit(1);
    if (row) return row;
    const [made] = await this.db.insert(subscriptions).values({ businessId, planId: 'free' }).onConflictDoNothing().returning();
    return made ?? (await this.db.select().from(subscriptions).where(eq(subscriptions.businessId, businessId)).limit(1))[0]!;
  }

  private async ownerOf(businessId: string): Promise<string | null> {
    const [m] = await this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.businessId, businessId), eq(memberships.role, 'owner'), isNull(memberships.removedAt)))
      .limit(1);
    return m?.userId ?? null;
  }

  /** The owner's stores, oldest first. */
  private async storesOfOwner(userId: string) {
    return this.db
      .select({ id: businesses.id, name: businesses.name, createdAt: businesses.createdAt })
      .from(memberships)
      .innerJoin(businesses, eq(businesses.id, memberships.businessId))
      .where(and(eq(memberships.userId, userId), eq(memberships.role, 'owner'), isNull(memberships.removedAt)))
      .orderBy(asc(businesses.createdAt));
  }

  /** The trial this store gets (none for an owner's second store: Dukan Pro covers more stores). */
  private async trialOf(businessId: string, createdAt: Date): Promise<{ end: Date; limits: PlanLimits } | null> {
    const launch = this.launch();
    if (launch && createdAt < launch) return { end: new Date(launch.getTime() + this.env.EXISTING_SHOP_DAYS * DAY), limits: EXISTING_LIMITS };
    const owner = await this.ownerOf(businessId);
    if (owner) {
      const later = (await this.storesOfOwner(owner)).filter((s) => !launch || s.createdAt >= launch);
      if (later.length && later[0]!.id !== businessId) return null;
    }
    return { end: new Date(createdAt.getTime() + this.env.TRIAL_DAYS * DAY), limits: TRIAL_LIMITS };
  }

  /** Dukan Pro paid on another store of the same owner covers this one (up to its stores). */
  private async coverOf(businessId: string, now: Date, all: PlanDto[]): Promise<{ until: Date; name: string; plan: PlanDto } | null> {
    const owner = await this.ownerOf(businessId);
    if (!owner) return null;
    const stores = await this.storesOfOwner(owner);
    if (stores.length < 2) return null;
    const subs = await this.db.select().from(subscriptions).where(sql`${subscriptions.businessId} in (${sql.join(stores.map((s) => sql`${s.id}`), sql`, `)})`);
    const activeOf = (id: string) => subs.find((s) => s.businessId === id && s.periodEnd && s.periodEnd > now);
    for (const host of stores) {
      const s = activeOf(host.id);
      const plan = s && all.find((p) => p.id === s.planId);
      const n = (plan?.limits.stores ?? 1) - 1;
      if (!s || !plan || host.id === businessId || n <= 0) continue;
      const covered = stores.filter((x) => x.id !== host.id && !activeOf(x.id)).slice(0, n);
      if (covered.some((x) => x.id === businessId)) return { until: s.periodEnd!, name: host.name, plan };
    }
    return null;
  }

  /**
   * R18: the owner's whole account for More → Plan: each package (a paid plan on one store, covering
   * up to its number of stores), every store and what covers it, and the stores no package covers.
   */
  async account(businessId: string, now = new Date()) {
    const owner = await this.ownerOf(businessId);
    if (!owner) return null;
    const stores = await this.storesOfOwner(owner);
    if (!stores.length) return null;
    const rows = await Promise.all(stores.map(async (x) => ({ x, st: await this.status(x.id, now) })));
    const all = await this.listPlans(true);
    const subs = await this.db.select().from(subscriptions).where(inArray(subscriptions.businessId, stores.map((x) => x.id)));
    const packages = subs
      .filter((x) => x.periodEnd && x.periodEnd > now && x.planId !== 'free')
      .map((x) => {
        const plan = all.find((p) => p.id === x.planId);
        return { businessId: x.businessId, store: stores.find((y) => y.id === x.businessId)?.name ?? '', planId: x.planId, planName: plan?.name ?? x.planId, until: x.periodEnd!.toISOString(), covers: plan?.limits.stores ?? 1 };
      });
    const list = rows.map(({ x, st }) => ({
      businessId: x.id,
      name: x.name,
      planName: st.planName,
      state: st.state,
      until: st.until,
      coveredBy: st.coveredBy ?? null,
      covered: st.state === 'active' || st.state === 'grace' || st.state === 'trial',
    }));
    return {
      packages,
      stores: list,
      storesCovered: packages.reduce((n, p) => n + p.covers, 0),
      storesUsed: list.filter((x) => x.covered && x.state !== 'trial').length,
      uncovered: list.filter((x) => !x.covered).map((x) => x.name),
    };
  }

  /** Saved bills that count (cancelled ones too; sample shop bills never), since `from` (IST date). */
  async billsSince(businessId: string, from: string | null): Promise<number> {
    const rows = await this.db.execute<{ n: number }>(
      sql`select count(*)::int as n from sync_records where business_id = ${businessId} and table_name = 'invoices' and deleted = false
          and data->>'status' in ('saved', 'cancelled') and coalesce(data->>'sample', 'false') <> 'true'
          ${from ? sql`and data->>'date' >= ${from}` : sql``}`,
    );
    return Number(rows.rows[0]?.n ?? 0);
  }

  async status(businessId: string, now = new Date(), userId?: string): Promise<BillingStatusDto> {
    // Worked out at most every 30 s per store (sync asks often); a test's other "now" is never cached.
    const live = Math.abs(now.getTime() - Date.now()) < 1000;
    const hit = live ? this.cache.get(businessId) : undefined;
    let base = hit && Date.now() - hit.at < 30_000 ? hit.value : undefined;
    if (!base) {
      base = await this.work(businessId, now);
      if (live) this.cache.set(businessId, { at: Date.now(), value: base });
    }
    if (!userId) return base;
    return { ...base, staffPaused: await this.staffPaused(businessId, userId, base) };
  }

  private async work(businessId: string, now: Date): Promise<BillingStatusDto> {
    const s = await this.sub(businessId);
    const all = await this.listPlans(true);
    const free = all.find((p) => p.id === 'free') ?? SEED[0]!;
    const [biz] = await this.db.select({ createdAt: businesses.createdAt }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
    const paid = s.periodEnd ? all.find((p) => p.id === s.planId) : undefined;
    const graceEnd = s.periodEnd ? new Date(s.periodEnd.getTime() + this.env.GRACE_DAYS * DAY) : null;
    const month = new Date(now.getTime() + IST).toISOString().slice(0, 7);

    let state: BillingStatusDto['state'] = 'free';
    let plan: PlanDto = free;
    let limits = free.limits;
    let until: Date | null = null;
    let coveredBy: string | null = null;
    let billsUsed: number;
    const cover = paid && s.periodEnd! > now ? null : await this.coverOf(businessId, now, all);
    if (paid && isPaidPlan(paid) && s.periodEnd! > now) {
      state = 'active';
      plan = paid;
      limits = paid.limits;
      until = s.periodEnd;
    } else if (cover) {
      state = 'active';
      plan = cover.plan;
      limits = cover.plan.limits;
      until = cover.until;
      coveredBy = cover.name;
    } else if (paid && isPaidPlan(paid) && graceEnd! > now) {
      state = 'grace';
      plan = paid;
      limits = paid.limits;
      until = graceEnd;
    } else if (!s.periodEnd && biz) {
      const trial = await this.trialOf(businessId, biz.createdAt);
      const used = trial?.limits.billsTotal != null ? await this.billsSince(businessId, null) : 0;
      if (trial && trial.end > now && (trial.limits.billsTotal == null || used < trial.limits.billsTotal)) {
        state = 'trial';
        plan = all.find((p) => p.id === 'pro') ?? SEED[2]!;
        limits = trial.limits;
        until = trial.end;
      }
    }
    if (state === 'trial' && limits.billsTotal != null) billsUsed = await this.billsSince(businessId, null);
    else if (state === 'free') billsUsed = await this.billsSince(businessId, `${month}-01`);
    else billsUsed = await this.billsSince(businessId, new Date(now.getTime() + IST - 365 * DAY).toISOString().slice(0, 10));

    return {
      planId: plan.id,
      planName: plan.name,
      state,
      until: until?.toISOString() ?? null,
      daysLeft: until ? Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY)) : null,
      limits,
      features: featuresOf(limits),
      billsUsed,
      enforced: this.enforced(now),
      referralCode: referralCodeOf(businessId),
      canPay: !!(this.env.RAZORPAY_KEY_ID && this.env.RAZORPAY_KEY_SECRET),
      serverTime: now.toISOString(),
      graceDays: this.env.GRACE_DAYS,
      after: state !== 'free' ? { planId: free.id, planName: free.name, limits: free.limits, features: featuresOf(free.limits) } : null,
      coveredBy,
      payUpi: this.env.APNAGALLA_UPI_ID ?? null,
      supportPhone: this.env.APNAGALLA_SUPPORT_PHONE ?? null,
    };
  }

  /** Staff beyond the plan's staff (the latest to join first) can't use the store until it upgrades. */
  private async staffPaused(businessId: string, userId: string, st: BillingStatusDto): Promise<boolean> {
    if (!st.enforced || st.limits.staff == null) return false;
    const staff = await this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.businessId, businessId), eq(memberships.role, 'staff'), isNull(memberships.removedAt)))
      .orderBy(asc(memberships.createdAt));
    const at = staff.findIndex((m) => m.userId === userId);
    return at >= 0 && at >= st.limits.staff;
  }

  /** New bills or records arrived: count again next time. */
  forget(businessId: string): void {
    this.cache.delete(businessId);
  }

  async isStaffPaused(businessId: string, userId: string): Promise<boolean> {
    return (await this.status(businessId, new Date(), userId)).staffPaused === true;
  }

  /** The store has this feature (always true while limits are off). */
  async allows(businessId: string, feature: PlanFeature): Promise<boolean> {
    const st = await this.status(businessId);
    return !st.enforced || (st.features ?? []).includes(feature);
  }

  /** Price for a plan and period after a code (and the unused days of a smaller plan); codes are checked, never trusted from the phone. */
  async quote(
    businessId: string,
    planId: string,
    period: string,
    code?: string | null,
  ): Promise<{ amount: number; gst: number; total: number; code: string | null; extraDays: number; note: string | null; credit: number }> {
    const all = await this.listPlans();
    const plan = all.find((p) => p.id === planId);
    if (!plan || !isPaidPlan(plan)) throw badRequest('plan', 'Pick a paid plan');
    // Plans with prices per period are sold only for those; older plans by month or year.
    const byPeriod = Object.keys(plan.prices ?? {}).length > 0;
    let amount = byPeriod ? (plan.prices?.[period] ?? 0) : period === 'year' ? plan.priceYearly || plan.priceMonthly * 12 : period === 'month' ? plan.priceMonthly : 0;
    if (!amount) throw badRequest('period', 'This plan is not sold for that period');
    let extraDays = 0;
    let used: string | null = null;
    const notes: string[] = [];

    // Moving up mid-period: the unused days of the current plan come off; moving down waits for the end.
    let credit = 0;
    const now = await this.status(businessId);
    if (now.state === 'active' && !now.coveredBy && now.planId !== planId) {
      const current = all.find((p) => p.id === now.planId);
      const yearOf = (p: PlanDto | undefined) => p?.prices?.['12'] ?? p?.priceYearly ?? 0;
      if (current && yearOf(current) > yearOf(plan)) throw badRequest('downgrade', `You can move to ${plan.name} when your ${current.name} plan ends.`);
      if (current) {
        credit = Math.min(amount, Math.round((yearOf(current) / 365) * (now.daysLeft ?? 0)));
        amount -= credit;
        if (credit) notes.push(`Unused ${current.name} days`);
      }
    }

    const c = code?.trim().toUpperCase();
    if (c) {
      const [coupon] = await this.db.select().from(coupons).where(eq(coupons.code, c)).limit(1);
      if (coupon) {
        if ((coupon.validTo && coupon.validTo < new Date()) || (coupon.maxUses != null && coupon.used >= coupon.maxUses)) throw badRequest('code', 'This code has ended');
        if (coupon.kind === 'pct') amount = Math.round(amount * (1 - Math.min(coupon.value, 100) / 100));
        else if (coupon.kind === 'amount') amount = Math.max(0, amount - coupon.value);
        else extraDays = coupon.value;
        used = c;
        notes.push(coupon.kind === 'days' ? `${coupon.value} extra days` : `Code ${c}`);
      } else if (/^AG[0-9A-F]{6}$/.test(c) && c !== referralCodeOf(businessId)) {
        const referrer = await this.db
          .select({ id: businesses.id })
          .from(businesses)
          .where(sql`upper(replace(${businesses.id}::text, '-', '')) like ${`${c.slice(2)}%`}`)
          .limit(1);
        if (!referrer.length) throw badRequest('code', 'This code is not valid');
        amount = Math.round(amount * (1 - this.env.REFERRAL_DISCOUNT_PCT / 100));
        used = c;
        notes.push(`Referral ${c}`);
      } else throw badRequest('code', 'This code is not valid');
    }
    const g = withGst(amount, GST_PCT);
    return { ...g, code: used, extraDays, note: notes.join(' · ') || null, credit };
  }

  /**
   * Pay for a plan. how = 'link': a Razorpay payment link (opens in a new tab; the webhook extends
   * the plan). how = 'checkout': a Razorpay order for Standard Checkout (the popup on our page); the
   * page sends back the signed result to verifyCheckout, and the order.paid webhook is the backup.
   */
  async createPaymentLink(businessId: string, userId: string, planId: string, period: string, code?: string | null, how: PayHow = 'link'): Promise<PayStart> {
    if (!this.env.RAZORPAY_KEY_ID || !this.env.RAZORPAY_KEY_SECRET) throw badRequest('billing_off', 'Online payment is not set up yet. Please contact ApnaGalla.');
    const q = await this.quote(businessId, planId, period, code);
    const [biz] = await this.db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
    const [payment] = await this.db.insert(platformPayments).values({ businessId, planId, period, amount: q.amount, gst: q.gst, total: q.total, code: q.code }).returning({ id: platformPayments.id });
    return this.startPayment(how, payment!.id, q.total, `ApnaGalla ${planId} (${periodLabel(period)}) — ${biz?.name ?? ''}`, { businessId, planId, period, userId });
  }

  /** R18: a Razorpay link for AI credits (web only; the price is worked out by the AI credit service). */
  async createCreditLink(businessId: string, userId: string, q: { credits: number; amount: number; gst: number; total: number }, how: PayHow = 'link'): Promise<PayStart> {
    if (!this.env.RAZORPAY_KEY_ID || !this.env.RAZORPAY_KEY_SECRET) throw badRequest('billing_off', 'Online payment is not set up yet. Please contact ApnaGalla.');
    const [biz] = await this.db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
    const [payment] = await this.db
      .insert(platformPayments)
      .values({ businessId, planId: 'credits', period: String(q.credits), amount: q.amount, gst: q.gst, total: q.total })
      .returning({ id: platformPayments.id });
    return this.startPayment(how, payment!.id, q.total, `ApnaGalla AI credits (${q.credits}) — ${biz?.name ?? ''}`, { businessId, planId: 'credits', period: String(q.credits), userId });
  }

  /** Admin: credits paid outside the app (cash, bank, UPI). Paid at once, with a GST invoice. */
  async recordOfflineCredits(businessId: string, q: { credits: number; amount: number; gst: number; total: number }, ref: string): Promise<void> {
    const linkId = `offline_${randomUUID()}`;
    await this.db.insert(platformPayments).values({ businessId, planId: 'credits', period: String(q.credits), amount: q.amount, gst: q.gst, total: q.total, code: `offline:${ref}`.slice(0, 80), linkId });
    await this.markPaid(linkId);
  }

  private startPayment(how: PayHow, paymentId: string, total: number, description: string, notes: Record<string, string>): Promise<PayStart> {
    return how === 'checkout' ? this.razorpayOrder(paymentId, total, description, notes) : this.razorpayLink(paymentId, total, description, notes);
  }

  private razorpayAuth(): string {
    return `Basic ${Buffer.from(`${this.env.RAZORPAY_KEY_ID}:${this.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`;
  }

  /** Standard Checkout: every payment needs a Razorpay order first (payments without one are refunded). */
  private async razorpayOrder(paymentId: string, total: number, description: string, notes: Record<string, string>): Promise<PayStart> {
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { authorization: this.razorpayAuth(), 'content-type': 'application/json' },
      // receipt: our payment id (36 characters; Razorpay allows 40).
      body: JSON.stringify({ amount: total, currency: 'INR', receipt: paymentId, notes: { ...notes, paymentId } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw badRequest('billing', `Payment could not be started (${r.status})`);
    const order = (await r.json()) as { id: string; amount: number; currency: string };
    // The order id takes the place of the link id, so markPaid finds the payment either way.
    await this.db.update(platformPayments).set({ linkId: order.id }).where(eq(platformPayments.id, paymentId));
    return { checkout: { keyId: this.env.RAZORPAY_KEY_ID!, orderId: order.id, amount: order.amount, currency: order.currency, description: description.slice(0, 255) } };
  }

  /**
   * Standard Checkout's success handler sends the three signed values here. The signature is
   * HMAC-SHA256(order_id + "|" + payment_id) with the key secret; only then is the payment marked paid.
   */
  async verifyCheckout(businessId: string, v: { orderId: string; paymentId: string; signature: string }): Promise<{ paid: true }> {
    const secret = this.env.RAZORPAY_KEY_SECRET;
    if (!secret) throw badRequest('billing_off', 'Online payment is not set up yet. Please contact ApnaGalla.');
    const expected = createHmac('sha256', secret).update(`${v.orderId}|${v.paymentId}`).digest('hex');
    if (expected.length !== v.signature.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(v.signature))) throw badRequest('signature', 'This payment could not be confirmed');
    const [p] = await this.db.select({ businessId: platformPayments.businessId }).from(platformPayments).where(eq(platformPayments.linkId, v.orderId)).limit(1);
    if (!p || p.businessId !== businessId) throw badRequest('order', 'This payment is not for this store');
    await this.markPaid(v.orderId);
    this.cache.delete(businessId);
    return { paid: true };
  }

  private async razorpayLink(paymentId: string, total: number, description: string, notes: Record<string, string>): Promise<PayStart> {
    const r = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: { authorization: this.razorpayAuth(), 'content-type': 'application/json' },
      body: JSON.stringify({ amount: total, currency: 'INR', description: description.slice(0, 2048), reference_id: paymentId, notes: { ...notes, paymentId }, reminder_enable: true }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw badRequest('billing', `Payment link could not be made (${r.status})`);
    const link = (await r.json()) as { id: string; short_url: string };
    await this.db.update(platformPayments).set({ linkId: link.id, linkUrl: link.short_url }).where(eq(platformPayments.id, paymentId));
    return { url: link.short_url };
  }

  /** Razorpay calls this when a link or a checkout order is paid (signed with the webhook secret). */
  async webhook(rawBody: string, signature: string | undefined): Promise<'ok' | 'ignored'> {
    const secret = this.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !signature) throw badRequest('signature', 'Not signed');
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    if (expected.length !== signature.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) throw badRequest('signature', 'Bad signature');
    const event = JSON.parse(rawBody) as {
      event?: string;
      payload?: { payment_link?: { entity?: { id?: string } }; order?: { entity?: { id?: string } }; payment?: { entity?: { order_id?: string } } };
    };
    // payment_link.paid: a link. order.paid / payment.captured: Standard Checkout (backup for a closed page).
    const linkId =
      event.event === 'payment_link.paid'
        ? event.payload?.payment_link?.entity?.id
        : event.event === 'order.paid'
          ? (event.payload?.order?.entity?.id ?? event.payload?.payment?.entity?.order_id)
          : event.event === 'payment.captured'
            ? event.payload?.payment?.entity?.order_id
            : undefined;
    if (!linkId) return 'ignored';
    await this.markPaid(linkId);
    return 'ok';
  }

  /** Marks a payment paid (once), extends the plan and gives it an invoice number. */
  async markPaid(linkId: string, now = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(platformPayments).where(eq(platformPayments.linkId, linkId)).for('update').limit(1);
      if (!p || p.status === 'paid') return;
      const fy = financialYearLabel(new Date(now.getTime() + IST).toISOString().slice(0, 10));
      const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(platformPayments).where(and(isNotNull(platformPayments.invoiceNo), sql`${platformPayments.invoiceNo} like ${`AG/${fy}/%`}`));
      const invoiceNo = `AG/${fy}/${String(Number(count?.n ?? 0) + 1).padStart(5, '0')}`;
      await tx.update(platformPayments).set({ status: 'paid', paidAt: now, invoiceNo }).where(eq(platformPayments.id, p.id));
      if (p.planId === 'credits') {
        if (!this.onCreditsPaid) throw new Error('AI credits are not set up');
        await this.onCreditsPaid(tx as unknown as DB, { id: p.id, businessId: p.businessId, credits: Number(p.period), invoiceNo, offlineRef: p.code?.startsWith('offline:') ? p.code.slice(8) : null });
        await audit(tx as unknown as DB, { businessId: p.businessId, actorUserId: null, action: 'billing.credits_paid', detail: { credits: Number(p.period), total: p.total, invoiceNo } });
        return;
      }
      const [s] = await tx.select().from(subscriptions).where(eq(subscriptions.businessId, p.businessId)).limit(1);
      // Renewing the same plan adds to its end; moving up starts now (the unused days came off the price).
      const from = s?.periodEnd && s.periodEnd > now && s.planId === p.planId ? s.periodEnd : now;
      let extra = 0;
      if (p.code) {
        const [c] = await tx.select().from(coupons).where(eq(coupons.code, p.code)).limit(1);
        if (c) {
          await tx.update(coupons).set({ used: c.used + 1 }).where(eq(coupons.code, c.code));
          if (c.kind === 'days') extra = c.value;
        }
      }
      const end = addMonths(from, p.period);
      end.setTime(end.getTime() + extra * DAY);
      const [partner] = p.code ? await tx.select({ partner: coupons.partner }).from(coupons).where(eq(coupons.code, p.code)).limit(1) : [];
      await tx
        .insert(subscriptions)
        .values({ businessId: p.businessId, planId: p.planId, periodEnd: end, referredBy: p.code, partnerCode: partner?.partner ?? null })
        .onConflictDoUpdate({ target: subscriptions.businessId, set: { planId: p.planId, periodEnd: end, updatedAt: now, ...(partner?.partner ? { partnerCode: partner.partner } : {}) } });
      await audit(tx as unknown as DB, { businessId: p.businessId, actorUserId: null, action: 'billing.paid', detail: { planId: p.planId, period: p.period, total: p.total, invoiceNo } });
    });
    this.cache.clear();
  }

  /** The store's paid invoices from ApnaGalla, with what the GST invoice needs. */
  async invoices(businessId: string): Promise<PlatformInvoiceDto[]> {
    const rows = await this.db.select().from(platformPayments).where(and(eq(platformPayments.businessId, businessId), eq(platformPayments.status, 'paid'))).orderBy(desc(platformPayments.paidAt));
    const [biz] = await this.db.select({ name: businesses.name, state: businesses.state, city: businesses.city }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
    // The store's own GSTIN (from its business profile) goes on ApnaGalla's invoice so it can claim the input tax.
    const [prof] = await this.db
      .select({ data: syncRecords.data })
      .from(syncRecords)
      .where(and(eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, 'profiles'), eq(syncRecords.id, businessId)))
      .limit(1);
    const g = String((prof?.data as { gstin?: unknown } | undefined)?.gstin ?? '').trim().toUpperCase();
    const buyerGstin = /^\d{2}[A-Z0-9]{13}$/.test(g) ? g : null;
    return rows.map((p) => ({
      id: p.id,
      invoiceNo: p.invoiceNo!,
      date: p.paidAt!.toISOString().slice(0, 10),
      planId: p.planId,
      period: p.period,
      amount: p.amount,
      gst: p.gst,
      gstPct: GST_PCT,
      total: p.total,
      seller: { name: this.env.APNAGALLA_LEGAL_NAME, gstin: this.env.APNAGALLA_GSTIN ?? null, address: this.env.APNAGALLA_ADDRESS, sac: this.env.PLAN_SAC },
      buyer: { name: biz?.name ?? '', place: [biz?.city, biz?.state].filter(Boolean).join(', '), gstin: buyerGstin },
    }));
  }

  /* ---------- admin ---------- */

  async createCoupon(c: { code: string; kind: 'pct' | 'amount' | 'days'; value: number; partner?: string | null; maxUses?: number | null; validTo?: string | null }): Promise<void> {
    await this.db.insert(coupons).values({ code: c.code.trim().toUpperCase(), kind: c.kind, value: c.value, partner: c.partner?.trim() || null, maxUses: c.maxUses ?? null, validTo: c.validTo ? new Date(c.validTo) : null });
  }

  async listCoupons() {
    return (await this.db.select().from(coupons).orderBy(desc(coupons.createdAt))).map((c) => ({ ...c, validTo: c.validTo?.toISOString() ?? null, createdAt: c.createdAt.toISOString() }));
  }

  /**
   * Admin: put a store on a plan (paid by UPI, cash or bank transfer). `months` adds to the end of the
   * same plan still running; `days` sets the end that many days from now (0 = no paid plan).
   */
  async setPlan(adminId: string, businessId: string, planId: string, opts: { days?: number; months?: number }): Promise<void> {
    const s = await this.sub(businessId);
    if (!(await this.listPlans(true)).some((p) => p.id === planId)) throw badRequest('plan', 'No such plan');
    const now = new Date();
    let end: Date | null;
    if (planId === 'free') end = now; // on Free from now: ends a trial too (a store that had a paid period gets no new trial)
    else if (opts.months) end = addMonths(s.periodEnd && s.periodEnd > now && s.planId === planId ? s.periodEnd : now, String(opts.months));
    else end = (opts.days ?? 0) > 0 ? new Date(now.getTime() + opts.days! * DAY) : null;
    await this.db.update(subscriptions).set({ planId, periodEnd: end, updatedAt: now }).where(eq(subscriptions.businessId, businessId));
    this.cache.clear();
    await audit(this.db, { businessId, actorUserId: adminId, action: 'billing.set_by_admin', detail: { planId, ...opts } });
  }

  /** Admin: paid plans ending in the next week, and paid stores above fair use. */
  async overview(now = new Date()): Promise<{ ending: { businessId: string; name: string; planId: string; until: string }[]; heavy: { businessId: string; name: string; bills: number }[] }> {
    const soon = new Date(now.getTime() + 7 * DAY);
    const ending = await this.db
      .select({ businessId: subscriptions.businessId, name: businesses.name, planId: subscriptions.planId, until: subscriptions.periodEnd })
      .from(subscriptions)
      .innerJoin(businesses, eq(businesses.id, subscriptions.businessId))
      .where(and(isNotNull(subscriptions.periodEnd), sql`${subscriptions.periodEnd} > ${now}`, sql`${subscriptions.periodEnd} <= ${soon}`))
      .orderBy(asc(subscriptions.periodEnd));
    const from = new Date(now.getTime() + IST - 365 * DAY).toISOString().slice(0, 10);
    const heavy = await this.db.execute<{ business_id: string; name: string; bills: number }>(
      sql`select r.business_id, b.name, count(*)::int as bills from sync_records r join businesses b on b.id = r.business_id
          where r.table_name = 'invoices' and r.deleted = false and r.data->>'status' in ('saved', 'cancelled') and r.data->>'date' >= ${from}
          group by r.business_id, b.name having count(*) > ${FAIR_USE_BILLS_A_YEAR} order by bills desc limit 50`,
    );
    return {
      ending: ending.map((e) => ({ businessId: e.businessId, name: e.name, planId: e.planId, until: e.until!.toISOString() })),
      heavy: heavy.rows.map((h) => ({ businessId: h.business_id, name: h.name, bills: Number(h.bills) })),
    };
  }

  /* ---------- limits (only when enforced) ---------- */

  async checkStaff(businessId: string): Promise<void> {
    const st = await this.status(businessId);
    if (!st.enforced || st.limits.staff == null) return;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(memberships)
      .where(and(eq(memberships.businessId, businessId), eq(memberships.role, 'staff'), isNull(memberships.removedAt)));
    if (Number(row?.n ?? 0) >= st.limits.staff) {
      throw badRequest('plan_limit', st.limits.staff === 0 ? 'Staff logins come with Dukan and Dukan Pro. Upgrade in More → Plan.' : `Your plan allows ${st.limits.staff} staff. Upgrade to Dukan Pro to add more.`);
    }
  }

  async scansPerDay(businessId: string, fallback: number): Promise<number> {
    const st = await this.status(businessId);
    if (!st.enforced) return fallback;
    return Math.min(fallback, st.limits.scansPerDay ?? fallback);
  }
}
