import { db } from './db';
import type { CellValue, ExportTable } from './exportTable';
import { t } from './i18n';
import { buildLedger, moneyOf } from './ledger';
import type { Period } from './reports';

/**
 * R14 project report (contractors, services, Refrens-style): for each customer and site / project,
 * what was quoted, billed and received in the period, and what is still to come.
 */
export async function projectsTable(businessId: string, p: Period): Promise<ExportTable> {
  const inRange = (d: { date: string }) => d.date >= p.from && d.date <= p.to;
  const [estimates, invoices, notes, pays] = await Promise.all([
    db.estimates.where('businessId').equals(businessId).filter((e) => !e.deleted && e.status !== 'draft' && e.status !== 'declined' && inRange(e)).toArray(),
    db.invoices.where('businessId').equals(businessId).filter((i) => !i.deleted && i.status === 'saved' && inRange(i)).toArray(),
    db.creditNotes.where('businessId').equals(businessId).filter((n) => n.status === 'saved' && !n.deleted).toArray(),
    db.payments.where('businessId').equals(businessId).filter((x) => !x.deleted).toArray(),
  ]);
  const ledger = buildLedger(pays, notes);
  const rows = new Map<string, { customer: string; site: string; quoted: number; billed: number; received: number }>();
  const slot = (customer: string, site?: string) => {
    const k = `${customer}\u0000${site ?? ''}`;
    if (!rows.has(k)) rows.set(k, { customer, site: site ?? '', quoted: 0, billed: 0, received: 0 });
    return rows.get(k)!;
  };
  for (const e of estimates) slot(e.billTo?.name ?? t('Walk-in'), (e as { site?: string }).site).quoted += e.totals.grandTotal;
  for (const inv of invoices) {
    const s = slot(inv.billTo?.name ?? t('Walk-in'), inv.site);
    const m = moneyOf(inv, ledger);
    s.billed += m.due;
    s.received += m.paid;
  }
  const list = [...rows.values()].filter((r) => r.quoted || r.billed).sort((a, b) => b.billed + b.quoted - (a.billed + a.quoted));
  const table: CellValue[][] = list.map((r) => [r.customer, r.site || '—', r.quoted || null, r.billed, r.received, r.billed - r.received, Math.max(0, r.quoted - r.billed) || null]);
  const sum = (i: number) => table.reduce((a, r) => a + (Number(r[i]) || 0), 0);
  return {
    title: t('Projects: quoted, billed and received'),
    subtitle: [`${p.from} – ${p.to}`],
    columns: [{ label: t('Customer') }, { label: t('Site / project') }, { label: t('Quoted'), kind: 'money' }, { label: t('Billed'), kind: 'money' }, { label: t('Received'), kind: 'money' }, { label: t('To collect'), kind: 'money' }, { label: t('Still to bill'), kind: 'money' }],
    rows: table,
    foot: [[t('Total'), '', sum(2), sum(3), sum(4), sum(5), sum(6)]],
    fileBase: 'Projects',
  };
}
