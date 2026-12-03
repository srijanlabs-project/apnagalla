import { todayISO } from '@invoice/shared';
import { db, type Customer } from './db';
import type { CellValue, ExportTable } from './exportTable';
import { t } from './i18n';
import { buildLedger, moneyOf } from './ledger';

/** R13 ageing: how old the money each customer owes is. */
export const AGE_BUCKETS = [
  { label: '0–30', max: 30 },
  { label: '31–60', max: 60 },
  { label: '61–90', max: 90 },
  { label: '90+', max: Infinity },
] as const;

export interface AgeRow {
  customer: Customer;
  /** Paise in each bucket, same order as AGE_BUCKETS. */
  buckets: number[];
  total: number;
  oldestDays: number;
}

const daysBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));
export const bucketOf = (days: number) => AGE_BUCKETS.findIndex((b) => days <= b.max);

/**
 * Each unpaid bill is aged from its bill date; the opening balance counts as the oldest.
 * Khata payments not tied to a bill (and advances) clear the oldest money first.
 */
export async function ageing(businessId: string, today = todayISO()): Promise<AgeRow[]> {
  const customers = await db.customers.where('businessId').equals(businessId).filter((c) => !c.deleted).toArray();
  const [invoices, notes, pays] = await Promise.all([
    db.invoices.where('businessId').equals(businessId).filter((i) => i.status === 'saved' && !i.deleted).toArray(),
    db.creditNotes.where('businessId').equals(businessId).filter((n) => n.status === 'saved' && !n.deleted).toArray(),
    db.payments.where('businessId').equals(businessId).filter((p) => !p.deleted).toArray(),
  ]);
  const ledger = buildLedger(pays, notes);
  const open = new Map<string, { date: string; amount: number }[]>();
  for (const c of customers) if ((c.openingBalance ?? 0) > 0) open.set(c.id, [{ date: '0000-01-01', amount: c.openingBalance }]);
  for (const inv of invoices) {
    const id = inv.billTo?.customerId;
    if (!id) continue;
    const m = moneyOf(inv, ledger);
    const due = m.pending - m.refundDue;
    if (due <= 0) continue;
    if (!open.has(id)) open.set(id, []);
    open.get(id)!.push({ date: inv.date, amount: due });
  }
  const loose = new Map<string, number>();
  for (const p of pays) {
    if (p.invoiceId || !p.customerId || p.voidedAt) continue;
    loose.set(p.customerId, (loose.get(p.customerId) ?? 0) + (p.kind === 'refund' ? -p.amount : p.amount));
  }
  const rows: AgeRow[] = [];
  for (const customer of customers) {
    const list = (open.get(customer.id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    let credit = loose.get(customer.id) ?? 0;
    const buckets = [0, 0, 0, 0];
    let oldestDays = 0;
    for (const b of list) {
      let amt = b.amount;
      if (credit > 0) {
        const use = Math.min(credit, amt);
        credit -= use;
        amt -= use;
      }
      if (amt <= 0) continue;
      const days = b.date === '0000-01-01' ? 9999 : daysBetween(b.date, today);
      oldestDays = Math.max(oldestDays, days);
      buckets[bucketOf(days)]! += amt;
    }
    const total = buckets.reduce((s, v) => s + v, 0);
    if (total > 0) rows.push({ customer, buckets, total, oldestDays });
  }
  return rows.sort((a, b) => b.oldestDays - a.oldestDays || b.total - a.total);
}

export async function ageingTable(businessId: string): Promise<ExportTable> {
  const list = await ageing(businessId);
  const rows = list.map((r) => [r.customer.name, r.customer.phone ?? '', ...r.buckets.map((v) => v || null), r.total] as CellValue[]);
  const tot = (i: number) => list.reduce((s, r) => s + (i < 4 ? r.buckets[i]! : r.total), 0);
  return {
    title: t('Ageing of money to collect'),
    subtitle: [t('Days since the bill date, as on {date}', { date: todayISO() })],
    columns: [{ label: t('Customer') }, { label: t('Mobile') }, ...AGE_BUCKETS.map((b) => ({ label: t('{days} days', { days: b.label }), kind: 'money' as const })), { label: t('Total'), kind: 'money' as const }],
    rows,
    foot: [[t('Total'), '', tot(0), tot(1), tot(2), tot(3), tot(4)]],
    fileBase: 'Ageing',
  };
}
