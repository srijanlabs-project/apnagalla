/**
 * Figures for the desktop website's Home (wide screens). Each card's numbers come from the phone's own
 * data (Dexie), worked out here so they can be tested; the screen only draws them.
 */
import { addDaysISO, todayISO } from '@invoice/shared';
import { expiringSoon } from './batches';
import { cheques } from './cheques';
import { db, getMeta, setMeta, type Customer, type Estimate, type Invoice } from './db';
import { gstr3b } from './gstReturns';
import { buildLedger, moneyOf } from './ledger';
import { supplierDues } from './purchases';
import { salesSpeed, stockEvents, stockLevels } from './stock';

const DAY = 86_400_000;
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const live = <T extends { deleted?: boolean }>(x: T) => !x.deleted;

async function savedInvoices(businessId: string): Promise<Invoice[]> {
  return db.invoices.where('businessId').equals(businessId).filter((i) => i.status === 'saved' && !i.deleted).toArray();
}

async function liveLedger(businessId: string) {
  const [pays, notes] = await Promise.all([
    db.payments.where('businessId').equals(businessId).filter((p) => !p.deleted).toArray(),
    db.creditNotes.where('businessId').equals(businessId).filter((n) => n.status === 'saved' && !n.deleted).toArray(),
  ]);
  return buildLedger(pays, notes);
}

/* ---------- Payments to collect ---------- */

export interface CollectRow {
  customerId: string | null;
  name: string;
  phone?: string;
  bills: number;
  pending: number;
  overdue: number;
  oldestDays: number;
  /** Earliest due date among the unpaid bills not yet overdue. */
  nextDue: string | null;
}
export interface CollectCard {
  pending: number;
  bills: number;
  overdue: number;
  overdueBills: number;
  dueThisWeek: number;
  notDue: number;
  rows: CollectRow[];
}

/** Unpaid bills, by customer (walk-in bills each on their own), the most overdue first. */
export async function collectCard(businessId: string, today = todayISO()): Promise<CollectCard> {
  const [invoices, ledger, customers] = await Promise.all([savedInvoices(businessId), liveLedger(businessId), db.customers.where('businessId').equals(businessId).filter(live).toArray()]);
  const byId = new Map(customers.map((c) => [c.id, c]));
  const week = addDaysISO(today, 7);
  const rows = new Map<string, CollectRow>();
  const card: CollectCard = { pending: 0, bills: 0, overdue: 0, overdueBills: 0, dueThisWeek: 0, notDue: 0, rows: [] };
  for (const inv of invoices) {
    const m = moneyOf(inv, ledger);
    if (m.pending <= 0) continue;
    const cid = inv.billTo?.customerId ?? null;
    const key = cid ?? `bill:${inv.id}`;
    const c = cid ? byId.get(cid) : undefined;
    const row = rows.get(key) ?? { customerId: cid, name: c?.name ?? inv.billTo?.name ?? '', phone: c?.phone, bills: 0, pending: 0, overdue: 0, oldestDays: 0, nextDue: null };
    row.bills += 1;
    row.pending += m.pending;
    row.oldestDays = Math.max(row.oldestDays, daysBetween(inv.date, today));
    card.pending += m.pending;
    card.bills += 1;
    if (inv.dueDate && inv.dueDate < today) {
      row.overdue += m.pending;
      card.overdue += m.pending;
      card.overdueBills += 1;
    } else {
      if (inv.dueDate && (!row.nextDue || inv.dueDate < row.nextDue)) row.nextDue = inv.dueDate;
      if (inv.dueDate && inv.dueDate <= week) card.dueThisWeek += 1;
      else card.notDue += 1;
    }
    rows.set(key, row);
  }
  card.rows = [...rows.values()].sort((a, b) => b.overdue - a.overdue || b.oldestDays - a.oldestDays || b.pending - a.pending);
  return card;
}

/* ---------- Deliveries, next 3 days ---------- */

export interface DeliveryRow {
  kind: 'invoice' | 'estimate';
  id: string;
  number: string;
  name: string;
  items: number;
  value: number;
  date: string;
  assignee?: string;
}
export interface DeliveryCard {
  count: number;
  value: number;
  late: number;
  /** Date groups in order: late ones first (key 'late'), then each day. */
  groups: { key: string; rows: DeliveryRow[] }[];
}

export function deliveryCard(list: { kind: 'invoice' | 'estimate'; doc: Invoice | Estimate }[], today = todayISO(), days = 3): DeliveryCard {
  const last = addDaysISO(today, days - 1);
  const rows = list
    .filter((d) => !!d.doc.deliveryDate && d.doc.deliveryDate <= last)
    .map((d) => ({
      kind: d.kind,
      id: d.doc.id,
      number: d.doc.number,
      name: d.doc.billTo?.name ?? '',
      items: d.doc.lines.length,
      value: d.doc.totals.grandTotal,
      date: d.doc.deliveryDate!,
      assignee: d.doc.deliveryAssignee?.name,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const groups: DeliveryCard['groups'] = [];
  for (const r of rows) {
    const key = r.date < today ? 'late' : r.date;
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(r);
    else groups.push({ key, rows: [r] });
  }
  return { count: rows.length, value: rows.reduce((a, r) => a + r.value, 0), late: rows.filter((r) => r.date < today).length, groups };
}

/* ---------- Estimates waiting for a reply ---------- */

export interface EstimateCard {
  count: number;
  value: number;
  rows: { id: string; number: string; name: string; date: string; days: number; value: number }[];
  /** This month: estimates made, and how many became orders or bills. */
  monthMade: number;
  monthWon: number;
}

const isQuote = (e: Estimate) => !e.job && !e.challan && !e.order && !e.consignment && !e.online && !e.deleted;

export async function estimateCard(businessId: string, today = todayISO()): Promise<EstimateCard> {
  const all = (await db.estimates.where('businessId').equals(businessId).toArray()).filter(isQuote);
  const open = all.filter((e) => e.status === 'open').sort((a, b) => a.date.localeCompare(b.date));
  const month = today.slice(0, 7);
  const made = all.filter((e) => e.status !== 'draft' && e.date.startsWith(month));
  return {
    count: open.length,
    value: open.reduce((a, e) => a + e.totals.grandTotal, 0),
    rows: open.map((e) => ({ id: e.id, number: e.number, name: e.billTo?.name ?? '', date: e.date, days: daysBetween(e.date, today), value: e.totals.grandTotal })),
    monthMade: made.length,
    monthWon: made.filter((e) => e.status === 'accepted' || e.status === 'converted').length,
  };
}

/* ---------- GST this month ---------- */

export interface GstCard {
  onSales: number;
  onPurchases: number;
  toPay: number;
  /** The returns for last month: GSTR-1 by the 11th, GSTR-3B by the 20th. */
  returns: { name: 'GSTR-1' | 'GSTR-3B'; forMonth: string; due: string; daysLeft: number }[];
}

/** Due dates of the monthly returns for the month before `today` (or the next ones once those passed). */
export function gstDueDates(today = todayISO()): GstCard['returns'] {
  const [y, m] = today.split('-').map(Number);
  const out: GstCard['returns'] = [];
  for (const [name, day] of [['GSTR-1', 11], ['GSTR-3B', 20]] as const) {
    let dueY = y;
    let dueM = m;
    let due = `${dueY}-${String(dueM).padStart(2, '0')}-${day}`;
    if (due < today) {
      dueM += 1;
      if (dueM > 12) {
        dueM = 1;
        dueY += 1;
      }
      due = `${dueY}-${String(dueM).padStart(2, '0')}-${day}`;
    }
    const forDate = new Date(Date.UTC(dueY, dueM - 2, 1));
    out.push({ name, forMonth: forDate.toISOString().slice(0, 7), due, daysLeft: daysBetween(today, due) });
  }
  return out;
}

export async function gstCard(businessId: string, today = todayISO()): Promise<GstCard> {
  const g = await gstr3b(businessId, { from: `${today.slice(0, 7)}-01`, to: today });
  const tax = (h: { igst: number; cgst: number; sgst: number }) => h.igst + h.cgst + h.sgst;
  return { onSales: tax(g.outTaxable), onPurchases: tax(g.itc), toPay: Math.max(0, tax(g.payable)), returns: gstDueDates(today) };
}

/* ---------- Stock cards ---------- */

export async function expiryCard(businessId: string, today = todayISO()) {
  const list = await expiringSoon(businessId, 30, today);
  return list.map((b) => ({ ...b, days: daysBetween(today, b.expiry) })).sort((a, b) => a.days - b.days);
}

export interface DeadRow {
  id: string;
  name: string;
  qty: number;
  value: number;
  /** Days since it last sold; null = never sold. */
  days: number | null;
}

/** Items on the shelf that have not sold for `days` days (or never), the most money stuck first. */
export async function deadStockCard(businessId: string, today = todayISO(), days = 60): Promise<{ count: number; value: number; rows: DeadRow[] }> {
  const [items, events] = await Promise.all([db.items.where('businessId').equals(businessId).filter((i) => !i.deleted && i.trackStock !== false).toArray(), stockEvents(businessId)]);
  const rows: DeadRow[] = [];
  for (const it of items) {
    const ev = events.get(it.id) ?? [];
    const qty = ev.reduce((a, e) => a + e.qty, 0);
    if (qty <= 0) continue;
    const lastSale = ev.filter((e) => e.kind === 'sale').reduce<string | null>((a, e) => (!a || e.date > a ? e.date : a), null);
    const firstIn = ev.reduce<string | null>((a, e) => (!a || e.date < a ? e.date : a), null);
    const since = lastSale ? daysBetween(lastSale, today) : firstIn ? daysBetween(firstIn, today) : 0;
    if (since < days) continue;
    rows.push({ id: it.id, name: it.name, qty, value: Math.round(qty * (it.purchasePrice ?? 0)), days: lastSale ? since : null });
  }
  rows.sort((a, b) => b.value - a.value);
  return { count: rows.length, value: rows.reduce((a, r) => a + r.value, 0), rows };
}

export async function lowStockCard(businessId: string) {
  const [items, levels, speed] = await Promise.all([
    db.items.where('businessId').equals(businessId).filter((i) => !i.deleted && i.lowStock != null && i.trackStock !== false).toArray(),
    stockLevels(businessId),
    salesSpeed(businessId, 30),
  ]);
  return items
    .map((i) => ({ id: i.id, name: i.name, unit: i.unit, qty: levels.get(i.id) ?? 0, perDay: speed.get(i.id) ?? 0, lowStock: i.lowStock! }))
    .filter((r) => r.qty <= r.lowStock)
    .sort((a, b) => (a.perDay > 0 ? a.qty / a.perDay : 1e9) - (b.perDay > 0 ? b.qty / b.perDay : 1e9) || a.qty - b.qty);
}

export async function suppliersCard(businessId: string, today = todayISO()) {
  const dues = await supplierDues(businessId, today);
  const week = addDaysISO(today, 7);
  return { due: dues.reduce((a, d) => a + d.unpaid, 0), thisWeek: dues.filter((d) => d.dueDate <= week).reduce((a, d) => a + d.unpaid, 0), rows: dues };
}

/* ---------- Customers who stopped coming, monthly lists ---------- */

export interface LapsedRow {
  customer: Customer;
  every: number;
  last: string;
  perMonth: number;
}

/**
 * Regulars who stopped coming: at least 3 bills in the 4 months before, usually every 3 weeks or less,
 * and nothing for 30 days (and for more than twice their usual gap).
 */
export async function lapsedCard(businessId: string, today = todayISO()): Promise<LapsedRow[]> {
  const [customers, invoices] = await Promise.all([db.customers.where('businessId').equals(businessId).filter((c) => !c.deleted && !c.stage).toArray(), savedInvoices(businessId)]);
  const from = addDaysISO(today, -150);
  const byCustomer = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    const id = inv.billTo?.customerId;
    if (!id || inv.date < from) continue;
    byCustomer.set(id, [...(byCustomer.get(id) ?? []), inv]);
  }
  const out: LapsedRow[] = [];
  for (const c of customers) {
    const bills = (byCustomer.get(c.id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    const dates = [...new Set(bills.map((b) => b.date))];
    if (dates.length < 3) continue;
    const last = dates.at(-1)!;
    const every = Math.round(daysBetween(dates[0], last) / (dates.length - 1));
    const gap = daysBetween(last, today);
    if (every > 21 || gap < 30 || gap < every * 2) continue;
    const span = Math.max(30, daysBetween(dates[0], last) + every);
    out.push({ customer: c, every: Math.max(1, every), last, perMonth: Math.round((bills.reduce((a, b) => a + b.totals.grandTotal, 0) * 30) / span) });
  }
  return out.sort((a, b) => b.perMonth - a.perMonth);
}

/** Customers with a monthly list whose month is up within `ahead` days (or already up), by date. */
export async function monthlyDueCard(businessId: string, today = todayISO(), ahead = 7) {
  const [customers, invoices] = await Promise.all([
    db.customers.where('businessId').equals(businessId).filter((c) => !c.deleted && (c.monthlyList?.length ?? 0) > 0).toArray(),
    savedInvoices(businessId),
  ]);
  const lastBill = new Map<string, string>();
  for (const inv of invoices) {
    const id = inv.billTo?.customerId;
    if (id && (!lastBill.has(id) || inv.date > lastBill.get(id)!)) lastBill.set(id, inv.date);
  }
  const until = addDaysISO(today, ahead);
  return customers
    .map((c) => ({ customer: c, items: c.monthlyList!.length, due: lastBill.has(c.id) ? addDaysISO(lastBill.get(c.id)!, 30) : today }))
    .filter((r) => r.due <= until && r.due >= addDaysISO(today, -15))
    .sort((a, b) => a.due.localeCompare(b.due));
}

/* ---------- Sales figures ---------- */

export async function salesByDay(businessId: string, days = 7, today = todayISO()): Promise<{ date: string; total: number }[]> {
  const from = addDaysISO(today, -(days - 1));
  const invoices = await db.invoices
    .where('[businessId+date]')
    .between([businessId, from], [businessId, today], true, true)
    .filter((i) => i.status === 'saved' && !i.deleted)
    .toArray();
  return Array.from({ length: days }, (_, k) => {
    const date = addDaysISO(from, k);
    return { date, total: invoices.filter((i) => i.date === date).reduce((a, i) => a + i.totals.grandTotal, 0) };
  });
}

/** This month's sales and last month's over the same days (1st to today's day), for the "↑ 12%" line. */
export async function monthSales(businessId: string, today = todayISO()): Promise<{ now: number; before: number }> {
  const start = `${today.slice(0, 7)}-01`;
  const [y, m] = today.split('-').map(Number);
  const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const prevEnd = `${prev}-${today.slice(8, 10)}`;
  const sum = async (from: string, to: string) =>
    (await db.invoices.where('[businessId+date]').between([businessId, from], [businessId, to], true, true).filter((i) => i.status === 'saved' && !i.deleted).toArray()).reduce((a, i) => a + i.totals.grandTotal, 0);
  return { now: await sum(start, today), before: await sum(`${prev}-01`, prevEnd) };
}

export async function topItems(businessId: string, days = 7, today = todayISO()): Promise<{ name: string; amount: number }[]> {
  const from = addDaysISO(today, -(days - 1));
  const invoices = await db.invoices.where('[businessId+date]').between([businessId, from], [businessId, today], true, true).filter((i) => i.status === 'saved' && !i.deleted).toArray();
  const by = new Map<string, number>();
  for (const inv of invoices) inv.lines.forEach((l, k) => by.set(l.name, (by.get(l.name) ?? 0) + (inv.totals.lines[k]?.amount ?? l.qty * l.rate)));
  return [...by.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount).slice(0, 5);
}

/** Today's bills by who made them (owner only). */
export async function staffSalesToday(businessId: string, today = todayISO()) {
  const invoices = await db.invoices.where('[businessId+date]').equals([businessId, today]).filter((i) => i.status === 'saved' && !i.deleted).toArray();
  const by = new Map<string, { name: string; bills: number; amount: number }>();
  for (const inv of invoices) {
    const name = inv.history.find((h) => h.byName)?.byName ?? '—';
    const r = by.get(inv.createdBy) ?? { name, bills: 0, amount: 0 };
    r.bills += 1;
    r.amount += inv.totals.grandTotal;
    by.set(inv.createdBy, r);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}

/** Bills by hour of the day over the last 30 days. */
export async function busyHours(businessId: string, today = todayISO()): Promise<number[]> {
  const from = addDaysISO(today, -29);
  const invoices = await db.invoices.where('[businessId+date]').between([businessId, from], [businessId, today], true, true).filter((i) => i.status === 'saved' && !i.deleted).toArray();
  const hours = Array.from({ length: 24 }, () => 0);
  for (const inv of invoices) hours[new Date(inv.createdAt).getHours()] += 1;
  return hours;
}

export async function chequesCard(businessId: string) {
  const [list, customers] = await Promise.all([cheques(businessId), db.customers.where('businessId').equals(businessId).toArray()]);
  const names = new Map(customers.map((c) => [c.id, c.name]));
  return list.filter((g) => g.status === 'pending').map((g) => ({ ...g, name: g.customerId ? names.get(g.customerId) ?? '' : '' }));
}

/** Jobs ready to hand over, and jobs due today or late. */
export async function jobsCard(businessId: string, today = todayISO()) {
  const jobs = await db.estimates.where('businessId').equals(businessId).filter((e) => !!e.job && !e.deleted && e.status !== 'declined' && e.status !== 'converted').toArray();
  const done = ['delivered', 'returned', 'cancelled'];
  return jobs
    .filter((e) => !done.includes(e.job!.stage) && (e.job!.stage === 'ready' || e.job!.stage === 'repaired' || (!!e.deliveryDate && e.deliveryDate <= today)))
    .map((e) => ({ id: e.id, number: e.number, title: e.job!.title ?? e.billTo?.name ?? '', name: e.billTo?.name ?? '', stage: e.job!.stage, due: e.deliveryDate ?? null, value: e.totals.grandTotal }));
}

/* ---------- Which cards, in which order (saved for this login on this computer) ---------- */

export const DESK_CARDS = [
  'wishes',
  'collect',
  'deliveries',
  'estimates',
  'gst',
  'expiry',
  'dead',
  'lapsed',
  'monthly',
  'recent',
  'chart',
  'lowstock',
  'suppliers',
  'topitems',
  'cheques',
  'jobs',
  'staff',
  'hours',
  'target',
] as const;
export type DeskCard = (typeof DESK_CARDS)[number];

/** Optional cards: off until switched on in Customise Home. */
export const DESK_OPTIONAL: DeskCard[] = ['cheques', 'jobs', 'staff', 'hours', 'target'];
/** Cards with cost, profit, GST or supplier money: never shown to a login that may not see cost. */
export const DESK_COST: DeskCard[] = ['gst', 'dead', 'suppliers'];
/** Cards only the owner sees. */
export const DESK_OWNER: DeskCard[] = ['staff', 'target'];

export interface DeskLayout {
  order: DeskCard[];
  hidden: DeskCard[];
}
const layoutKey = (userId: string) => `desk.home.${userId}`;

export function defaultLayout(): DeskLayout {
  return { order: [...DESK_CARDS], hidden: [...DESK_OPTIONAL] };
}

export async function deskLayout(userId: string): Promise<DeskLayout> {
  const saved = await getMeta<DeskLayout>(layoutKey(userId));
  if (!saved) return defaultLayout();
  // Cards added in a later version go at the end, switched off if optional.
  const order = [...saved.order.filter((k) => (DESK_CARDS as readonly string[]).includes(k)), ...DESK_CARDS.filter((k) => !saved.order.includes(k))];
  const hidden = [...saved.hidden.filter((k) => (DESK_CARDS as readonly string[]).includes(k)), ...DESK_OPTIONAL.filter((k) => !saved.order.includes(k))];
  return { order, hidden };
}

export async function saveDeskLayout(userId: string, layout: DeskLayout | null): Promise<void> {
  await setMeta(layoutKey(userId), layout);
}

/** The cards a login may see at all (cost and owner rules), in its order. */
export function allowedCards(layout: DeskLayout, who: { isOwner: boolean; seeCost: boolean }): DeskCard[] {
  return layout.order.filter((k) => (who.seeCost || !DESK_COST.includes(k)) && (who.isOwner || !DESK_OWNER.includes(k)));
}
