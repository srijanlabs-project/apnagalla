import { addDaysISO, todayISO } from '@invoice/shared';
import { db, type Invoice } from './db';
import { dueDates } from './recurring';
import { newId, newInvoiceDraft, putRecord, saveInvoice, type Actor } from './repo';

/**
 * R14 recurring invoices (rent, AMC, monthly supply, tuition…). A saved bill marked to repeat is
 * the pattern; each due date makes a new bill when the shop taps (never by itself, so two phones
 * can't bill twice). A made bill carries `repeatOf` + `repeatFor`.
 */
export type Repeat = NonNullable<Invoice['repeat']>;

export async function setRepeat(actor: Actor, inv: Invoice, every: Repeat['every'] | null): Promise<void> {
  if (!every) return void (await putRecord('invoices', actor, { ...inv, repeat: inv.repeat ? { ...inv.repeat, stopped: true } : null }));
  const start = every === 'month' ? nextMonthSameDay(inv.date) : addDaysISO(inv.date, 7);
  const day = every === 'month' ? Math.min(Number(inv.date.slice(8, 10)), 28) : new Date(`${inv.date}T00:00:00`).getDay();
  await putRecord('invoices', actor, { ...inv, repeat: { every, day, startDate: start } });
}

function nextMonthSameDay(date: string): string {
  let [y, m] = date.split('-').map(Number) as [number, number];
  m += 1;
  if (m > 12) (m = 1), (y += 1);
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(Number(date.slice(8, 10)), 28)).padStart(2, '0')}`;
}

export interface DueRepeat {
  pattern: Invoice;
  due: string[];
}

export async function dueRepeatBills(businessId: string, today = todayISO()): Promise<DueRepeat[]> {
  const bills = await db.invoices.where('businessId').equals(businessId).filter((i) => !i.deleted).toArray();
  const made = new Set(bills.filter((b) => b.repeatOf && b.status !== 'cancelled').map((b) => `${b.repeatOf}|${b.repeatFor}`));
  return bills
    .filter((b) => b.status === 'saved' && b.repeat && !b.repeat.stopped)
    .map((pattern) => ({ pattern, due: dueDates(pattern.repeat!, today).filter((d) => !made.has(`${pattern.id}|${d}`)) }))
    .filter((d) => d.due.length > 0);
}

/** Makes the bill for one due date (a saved bill at the pattern's prices). */
export async function makeRepeatBill(actor: Actor, pattern: Invoice, date: string): Promise<Invoice> {
  const draft = await newInvoiceDraft(actor);
  return saveInvoice(
    actor,
    {
      ...draft,
      date,
      dueDate: pattern.dueDate ? addDaysISO(date, Math.max(0, Math.round((Date.parse(pattern.dueDate) - Date.parse(pattern.date)) / 86_400_000))) : draft.dueDate,
      billTo: pattern.billTo,
      shipTo: pattern.shipTo,
      lines: pattern.lines.map((l) => ({ ...l, id: newId(), serials: undefined, batch: undefined })),
      overallDiscount: pattern.overallDiscount,
      charges: pattern.charges,
      taxMode: pattern.taxMode,
      notes: pattern.notes,
      terms: pattern.terms,
      repeatOf: pattern.id,
      repeatFor: date,
    },
    { finalize: true },
  );
}
