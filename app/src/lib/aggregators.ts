import { todayISO } from '@invoice/shared';
import { db, type Customer, type Expense } from './db';
import { t } from './i18n';
import type { Cell } from './importer';
import { receiveKhataPayment } from './khata';
import { saveExpense } from './purchases';
import { newId, newInvoiceDraft, putRecord, saveInvoice, type Actor } from './repo';

const nowIso = () => new Date().toISOString();

/**
 * R15 T2: Swiggy / Zomato order reports (CSV or Excel) → one bill a day to "Swiggy" (or "Zomato")
 * on khata, and the platform's commission and fees as an expense set off against that khata.
 * The payout then settles what is left. GST on these orders is paid by the platform (section 9(5)),
 * so the bills carry no GST.
 */
export type Platform = 'Swiggy' | 'Zomato';

export interface AggDay {
  date: string;
  orders: number;
  /** Paise: what customers paid for the food (before the platform's cut). */
  gross: number;
  /** Paise: commission, fees and other deductions. */
  cut: number;
}

const norm = (c: Cell | undefined) => String(c ?? '').trim().toLowerCase();

const toPaise = (c: Cell | undefined): number => {
  if (typeof c === 'number') return Math.round(c * 100);
  const n = Number(String(c ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

/** "2026-11-30", "30/11/2026", "30-11-2026 20:15", or an Excel date number → YYYY-MM-DD. */
export function toISODate(c: Cell | undefined): string | null {
  if (typeof c === 'number' && c > 30000 && c < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(c) * 86_400_000).toISOString().slice(0, 10);
  const s = String(c ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

const find = (head: string[], words: string[], not: string[] = []) => head.findIndex((h) => words.some((w) => h.includes(w)) && !not.some((w) => h.includes(w)));

/** Reads the report: finds the header row, the date, order value and deduction columns, and adds up each day. */
export function readAggregatorRows(rows: Cell[][]): { days: AggDay[]; skipped: number } | { error: string } {
  const hi = rows.findIndex((r) => r.some((c) => norm(c).includes('order')) && r.some((c) => norm(c).includes('date')));
  if (hi < 0) return { error: t('No order report found. Use the order-level report downloaded from the partner app.') };
  const head = rows[hi]!.map(norm);
  const date = find(head, ['order date', 'date']);
  const gross = find(head, ['customer payable', 'order value', 'bill value', 'item total', 'gross', 'subtotal', 'total'], ['commission', 'tax', 'gst', 'fee', 'payout', 'net']);
  const cuts = head.map((h, i) => ((h.includes('commission') || h.includes('fee') || h.includes('charges') || h.includes('deduction')) && !h.includes('%') && !h.includes('tax on') ? i : -1)).filter((i) => i >= 0);
  if (date < 0 || gross < 0) return { error: t('Could not find the date and order value columns in this report.') };
  const by = new Map<string, AggDay>();
  let skipped = 0;
  for (const r of rows.slice(hi + 1)) {
    const d = toISODate(r[date]);
    const g = toPaise(r[gross]);
    if (!d || g <= 0) {
      if (r.some((c) => norm(c))) skipped++;
      continue;
    }
    const day = by.get(d) ?? { date: d, orders: 0, gross: 0, cut: 0 };
    day.orders++;
    day.gross += g;
    day.cut += cuts.reduce((a, i) => a + Math.abs(toPaise(r[i])), 0);
    by.set(d, day);
  }
  return { days: [...by.values()].sort((a, b) => a.date.localeCompare(b.date)), skipped };
}

async function platformCustomer(actor: Actor, name: Platform): Promise<Customer> {
  const found = (await db.customers.where('businessId').equals(actor.businessId).toArray()).find((c) => !c.deleted && c.name.toLowerCase() === name.toLowerCase());
  if (found) return found;
  const now = nowIso();
  return putRecord('customers', actor, { id: newId(), businessId: actor.businessId, createdAt: now, updatedAt: now, updatedBy: actor.userId, name, billingAddress: {}, openingBalance: 0, group: t('Online platforms') } as Customer);
}

/** Days already imported for this platform are skipped, so the same report can be imported twice. */
export async function importAggregator(actor: Actor, platform: Platform, days: AggDay[]): Promise<{ bills: number; skipped: number }> {
  const customer = await platformCustomer(actor, platform);
  const tag = `${platform.toLowerCase()}:`;
  const done = new Set(
    (await db.invoices.where('businessId').equals(actor.businessId).filter((i) => !i.deleted && i.billTo?.customerId === customer.id && !!i.privateNotes?.startsWith(tag)).toArray()).map((i) => i.privateNotes!.slice(tag.length, tag.length + 10)),
  );
  let bills = 0;
  for (const d of days) {
    if (done.has(d.date) || d.date > todayISO()) continue;
    const draft = await newInvoiceDraft(actor);
    await saveInvoice(
      actor,
      {
        ...draft,
        date: d.date,
        dueDate: d.date,
        billTo: { customerId: customer.id, name: platform, address: {} },
        taxMode: 'none',
        lines: [{ id: newId(), name: t('{platform} orders ({n})', { platform, n: d.orders }), qty: 1, unit: 'pcs', rate: d.gross, rateIncludesTax: false, taxPct: 0 }],
        notes: t('GST on these orders is paid by {platform} (section 9(5)).', { platform }),
        privateNotes: `${tag}${d.date}`,
      },
      { finalize: true },
    );
    if (d.cut > 0) {
      const now = nowIso();
      await saveExpense(actor, { id: newId(), businessId: actor.businessId, createdAt: now, updatedAt: now, updatedBy: actor.userId, category: t('{platform} commission', { platform }), amount: d.cut, mode: 'bank', date: d.date, paidTo: platform, note: t('Kept by {platform} from the payout', { platform }) } as Expense);
      // The cut never reaches the bank: set it off against the platform's khata, so the payout settles the rest.
      await receiveKhataPayment(actor, customer, { amount: d.cut, mode: 'bank', date: d.date, note: t('{platform} commission and fees', { platform }) });
    }
    bills++;
  }
  return { bills, skipped: days.length - bills };
}
