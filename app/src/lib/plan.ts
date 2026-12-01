import { FEATURE_LABEL, PLAN_FEATURES, isSample, todayISO, type BillingStatusDto, type PlanFeature, type PlanLimits, type SyncTable } from '@invoice/shared';
import { api } from './api';
import { db, getMeta, setMeta, type BusinessSettings, type Customer, type Estimate, type Journal, type StockMove } from './db';
import { t } from './i18n';
import { CLIENT_KIND } from './platform';
import type { Actor } from './repo';

/**
 * The store's ApnaGalla plan on this phone. The server works it out; the phone keeps the last copy
 * (refreshed on every sync) and checks it before saving, so it works offline too. A bill made
 * offline is never lost: the server counts, it never refuses a phone's bill.
 */

const DAY = 86_400_000;
const keyOf = (businessId: string) => `plan:${businessId}`;

export interface KeptPlan {
  status: BillingStatusDto;
  /** This phone's time when it was fetched. */
  at: string;
}

/** What applies now. */
export interface PlanNow {
  enforced: boolean;
  state: BillingStatusDto['state'];
  planId: string;
  planName: string;
  limits: PlanLimits;
  features: PlanFeature[];
  watermark: boolean;
  staffPaused: boolean;
  /** The trial ended (time or bills) or a plan lapsed while this phone was offline. */
  moved: boolean;
  status: BillingStatusDto | null;
}

const ALL = [...PLAN_FEATURES];
const OPEN: PlanNow = { enforced: false, state: 'active', planId: '', planName: '', limits: {}, features: ALL, watermark: false, staffPaused: false, moved: false, status: null };

const listeners = new Set<() => void>();
/** Called when a store's plan changes on this phone. */
export function onPlanChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function keptPlan(businessId: string): Promise<KeptPlan | undefined> {
  return getMeta<KeptPlan>(keyOf(businessId));
}

export async function keepPlan(businessId: string, status: BillingStatusDto): Promise<void> {
  await setMeta(keyOf(businessId), { status, at: new Date().toISOString() } satisfies KeptPlan);
  for (const fn of listeners) fn();
}

/** Fetches the plan (after a sync, on the Plan page); offline it keeps the last copy. */
export async function refreshPlan(businessId: string): Promise<BillingStatusDto | null> {
  try {
    const { status } = await api.billing(businessId);
    await keepPlan(businessId, status);
    return status;
  } catch {
    return null;
  }
}

/** The kept plan, moved on if its time ran out since (never by a clock earlier than the server's). */
export function planNow(kept: KeptPlan | undefined, now = Date.now()): PlanNow {
  const s = kept?.status;
  if (!s || !s.enforced) return { ...OPEN, status: s ?? null, planId: s?.planId ?? '', planName: s?.planName ?? '', state: s?.state ?? 'active' };
  const at = Date.parse(kept!.at);
  const server = s.serverTime ? Date.parse(s.serverTime) : at;
  const time = Math.max(now, server + Math.max(0, now - at));
  let state = s.state;
  let limits = s.limits;
  let features = s.features ?? ALL;
  let planId = s.planId;
  let planName = s.planName;
  let moved = false;
  const until = s.until ? Date.parse(s.until) : null;
  const grace = (s.graceDays ?? 7) * DAY;
  const toFree = () => {
    if (!s.after) return;
    state = 'free';
    limits = s.after.limits;
    features = s.after.features;
    planId = s.after.planId;
    planName = s.after.planName;
    moved = true;
  };
  if (until != null && time > until) {
    if (s.state === 'active' && time <= until + grace) {
      state = 'grace';
      moved = true;
    } else toFree();
  }
  return { enforced: true, state, planId, planName, limits, features, watermark: limits.watermark === true, staffPaused: s.staffPaused === true, moved, status: s };
}

export async function currentPlan(businessId: string): Promise<PlanNow> {
  return planNow(await keptPlan(businessId));
}

export const hasFeature = (p: PlanNow, f: PlanFeature) => !p.enforced || p.features.includes(f);

/** Dukan has orders, jobs and the online store; the rest is Dukan Pro. */
export const featurePlanName = (f: PlanFeature) => (['orders', 'jobs', 'onlineStore'].includes(f) ? t('Dukan') : t('Dukan Pro'));

/** A save the plan doesn't allow. The app shows "Upgrade" for it (see PlanLimitSheet). */
export class PlanLimitError extends Error {
  readonly feature?: PlanFeature;
  constructor(message: string, feature?: PlanFeature) {
    super(message);
    this.feature = feature;
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('plan-limit', { detail: { message, feature } }));
  }
}

export const featureMessage = (f: PlanFeature) => t('{feature} comes with {plan}. Upgrade in More → Plan.', { feature: t(FEATURE_LABEL[f]), plan: featurePlanName(f) });
const needFeature = (f: PlanFeature) => new PlanLimitError(featureMessage(f), f);

/** Bills that count: saved (cancelled too: cancelling never frees room), never the sample shop's. */
async function billsCounted(businessId: string, fromDate: string | null): Promise<number> {
  return db.invoices
    .where('businessId')
    .equals(businessId)
    .filter((i) => !i.deleted && (i.status === 'saved' || i.status === 'cancelled') && !isSample(i) && (!fromDate || i.date >= fromDate))
    .count();
}

/** How much of the trial / Free limits is used (for the Plan page and banners). */
export async function planUsage(businessId: string, p: PlanNow): Promise<{ bills: number; billsLimit: number | null; items: number; customers: number }> {
  const trial = p.state === 'trial' && p.limits.billsTotal != null;
  const local = await billsCounted(businessId, trial ? null : `${todayISO().slice(0, 7)}-01`);
  // The server also counts other phones' bills not yet here.
  // (Free counts a month: the server's number is last month's once the month has turned.)
  const sameMonth = !!p.status?.serverTime && todayISO(new Date(p.status.serverTime)).slice(0, 7) === todayISO().slice(0, 7);
  const server = !p.moved && p.status?.billsUsed != null && (p.state === 'trial' || (p.state === 'free' && sameMonth)) ? p.status.billsUsed : 0;
  return {
    bills: Math.max(local, server),
    billsLimit: trial ? p.limits.billsTotal! : (p.limits.billsPerMonth ?? null),
    items: await db.items.where('businessId').equals(businessId).filter((i) => !i.deleted && !isSample(i)).count(),
    customers: await db.customers.where('businessId').equals(businessId).filter((c) => !c.deleted && !isSample(c)).count(),
  };
}

/** Before a bill is saved: the trial's or Free plan's bills, a paused staff login, billing on a computer. */
export async function assertCanBill(actor: Actor, bill: object): Promise<void> {
  const problem = await billProblem(actor, bill);
  if (problem) throw new PlanLimitError(problem.message, problem.feature);
}

/** Why a new bill can't be made now (null = it can). */
export async function billProblem(actor: Actor, bill: object = {}): Promise<{ message: string; feature?: PlanFeature } | null> {
  if (isSample(bill)) return null;
  let p = await currentPlan(actor.businessId);
  if (!p.enforced) return null;
  const login = loginProblem(actor, p);
  if (login) return login;
  let used = await planUsage(actor.businessId, p);
  // The trial's 100 bills are used: the store is on Free from here.
  if (p.state === 'trial' && used.billsLimit != null && used.bills >= used.billsLimit && p.status?.after) {
    p = { ...p, state: 'free', limits: p.status.after.limits, features: p.status.after.features, moved: true };
    used = await planUsage(actor.businessId, p);
  }
  if (used.billsLimit != null && used.bills >= used.billsLimit) {
    return {
      message:
        p.state === 'trial'
          ? t('The free trial’s {n} bills are used. Choose a plan in More → Plan to keep billing.', { n: used.billsLimit })
          : t('This month’s {n} free bills are used. Choose a plan in More → Plan to keep billing.', { n: used.billsLimit }),
    };
  }
  return null;
}

function loginProblem(actor: Actor, p: PlanNow): { message: string; feature?: PlanFeature } | null {
  if (actor.role !== 'owner' && p.staffPaused) return { message: t('This staff login is paused: the store’s plan has fewer staff logins. Ask the owner to upgrade.') };
  if (CLIENT_KIND === 'web' && !hasFeature(p, 'web')) return { message: featureMessage('web'), feature: 'web' };
  return null;
}

function assertLogin(actor: Actor, p: PlanNow) {
  const problem = loginProblem(actor, p);
  if (problem) throw new PlanLimitError(problem.message, problem.feature);
}

const FEATURE_OF_TABLE: Partial<Record<SyncTable, PlanFeature>> = {
  ledgers: 'books',
  loans: 'books',
  loanEntries: 'books',
  employees: 'team',
  attendance: 'team',
  visits: 'visits',
  schemes: 'loyalty',
  vouchers: 'loyalty',
  offers: 'loyalty',
  rentals: 'trades',
  savedReports: 'proReports',
};

/** Shop features (Invoice settings → Shop features) and the plan feature each needs. */
export const FEATURE_OF_EXTRA: Record<string, PlanFeature> = {
  onlineStore: 'onlineStore',
  jobs: 'jobs',
  orders: 'orders',
  books: 'books',
  staff: 'team',
  visits: 'visits',
  jewellery: 'trades',
  pharmacy: 'trades',
  vouchers: 'loyalty',
  rentals: 'trades',
  loyalty: 'loyalty',
};

/** What a settings change switches on that the plan may not have. */
function settingsNeeds(next: Partial<BusinessSettings>, prev: Partial<BusinessSettings> | undefined): PlanFeature[] {
  const out: PlanFeature[] = [];
  for (const [k, f] of Object.entries(FEATURE_OF_EXTRA)) {
    const on = (next.extras as Record<string, boolean> | undefined)?.[k] === true;
    const was = (prev?.extras as Record<string, boolean> | undefined)?.[k] === true;
    if (on && !was) out.push(f);
  }
  if (next.onlineStore?.enabled && !prev?.onlineStore?.enabled) out.push('onlineStore');
  if (next.loyalty?.enabled && !prev?.loyalty?.enabled) out.push('loyalty');
  if (next.jewellery && !prev?.jewellery) out.push('trades');
  if (next.lockBillsAfterDays != null && prev?.lockBillsAfterDays == null) out.push('team');
  return out;
}

/**
 * Before any record is saved on this phone: features the plan doesn't have (new entries only; what
 * is already there stays and can still be read and edited), the trial's or Free plan's items and
 * customers, a paused staff login, and billing on a computer.
 */
export async function assertPlanAllows(table: SyncTable, actor: Actor, record: Record<string, unknown>): Promise<void> {
  if (isSample(record) || record.deleted === true) return;
  const p = await currentPlan(actor.businessId);
  if (!p.enforced) return;
  assertLogin(actor, p);
  const existing = (await db.table(table).get(record.id as string)) as Record<string, unknown> | undefined;
  const fresh = !existing;

  if (table === 'settings') {
    const need = settingsNeeds(record as Partial<BusinessSettings>, existing as Partial<BusinessSettings> | undefined).find((f) => !hasFeature(p, f));
    if (need) throw needFeature(need);
    return;
  }
  if (fresh) {
    const f = FEATURE_OF_TABLE[table];
    if (f && !hasFeature(p, f)) throw needFeature(f);
    if (table === 'journals' && ((record as unknown as Journal).kind ?? 'journal') === 'journal' && !hasFeature(p, 'books')) throw needFeature('books');
    if (table === 'estimates') {
      const e = record as unknown as Estimate;
      if (e.job && !hasFeature(p, 'jobs')) throw needFeature('jobs');
      if ((e.order || e.challan || e.proforma || e.consignment) && !hasFeature(p, 'orders')) throw needFeature('orders');
    }
    if (table === 'stockMoves') {
      const m = record as unknown as StockMove;
      if ((m.kind === 'transfer' || m.godownId) && !hasFeature(p, 'godowns')) throw needFeature('godowns');
    }
  }
  if (table === 'customers') {
    const prices = (c?: Record<string, unknown>) => Object.keys(((c as unknown as Customer | undefined)?.itemPrices as object | undefined) ?? {}).length;
    if (prices(record) > prices(existing) && !hasFeature(p, 'customerPrices')) throw needFeature('customerPrices');
  }
  if (fresh && (table === 'items' || table === 'customers')) {
    const limit = table === 'items' ? p.limits.items : p.limits.customers;
    if (limit != null) {
      const used = await planUsage(actor.businessId, p);
      if ((table === 'items' ? used.items : used.customers) >= limit) {
        throw new PlanLimitError(
          table === 'items'
            ? t('Your plan allows {n} items. Choose a plan in More → Plan to add more.', { n: limit })
            : t('Your plan allows {n} customers. Choose a plan in More → Plan to add more.', { n: limit }),
        );
      }
    }
  }
}

/** PDFs and receipts carry the ApnaGalla mark on the trial and Free plan. */
export async function planWatermark(businessId: string): Promise<boolean> {
  const p = await currentPlan(businessId);
  return p.enforced && p.watermark;
}
