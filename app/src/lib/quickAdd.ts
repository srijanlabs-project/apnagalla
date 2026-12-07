import { addDaysISO } from '@invoice/shared';
import { db, type DocLine, type Invoice, type Item, type PriceLevel } from './db';
import { addOrMerge } from './mergeLines';
import { repriceLines, type CustomPrices } from './pricing';
import { newId } from './repo';

/*
 * Quick add (invoices, estimates, orders, challans): the counter keys as a sheet over the document.
 * A tap adds a line (or adds to the same line); a quantity can be chosen first. For a customer, a
 * tab of what they usually buy and "Same as last invoice".
 */

/** Adds `qty` of a line: onto the same item's line when nothing else differs, else a new line. */
export function addWithQty(lines: DocLine[], line: DocLine, qty: number): DocLine[] {
  return addOrMerge(lines, { ...line, qty });
}

/** Items that need more than a tap: size (sq ft…) or serial numbers. They open the line form. */
export const needsForm = (it: Pick<Item, 'pricing' | 'trackSerial'>) => (!!it.pricing && it.pricing !== 'unit') || !!it.trackSerial;

export interface Usual {
  /** Item id → on how many of the customer's invoices it was (last 6 months). */
  counts: Map<string, number>;
  /** Item id → quantity on their latest invoice. */
  lastQty: Map<string, number>;
  last?: Invoice;
}

/** What a customer usually buys: their saved invoices of the last 6 months (not this one). */
export async function customerUsual(businessId: string, customerId: string, today: string, exceptId?: string): Promise<Usual> {
  const since = addDaysISO(today, -183);
  const list = (await db.invoices.where('billTo.customerId').equals(customerId).toArray())
    .filter((i) => i.businessId === businessId && !i.deleted && i.id !== exceptId && i.status !== 'draft' && i.status !== 'cancelled' && i.date >= since)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const counts = new Map<string, number>();
  for (const inv of list) for (const id of new Set(inv.lines.map((l) => l.itemId).filter((x): x is string => !!x))) counts.set(id, (counts.get(id) ?? 0) + 1);
  const lastQty = new Map<string, number>();
  for (const l of list[0]?.lines ?? []) if (l.itemId) lastQty.set(l.itemId, (lastQty.get(l.itemId) ?? 0) + l.qty);
  return { counts, lastQty, last: list[0] };
}

/** The lines of an earlier invoice again, at today's prices for this customer, added to `lines`. */
export async function copyLines(lines: DocLine[], from: DocLine[], level: PriceLevel, custom?: CustomPrices): Promise<DocLine[]> {
  const items = await db.items.bulkGet(from.map((l) => l.itemId ?? ''));
  const copies = from
    .filter((l, i) => !l.itemId || (items[i] && !items[i]!.deleted))
    .map(({ batch: _b, expiry: _e, offer: _o, fromLineId: _f, ...l }) => ({ ...l, id: newId(), ...(l.serials ? { serials: [] } : {}) }) as DocLine);
  let out = lines;
  for (const l of await repriceLines(copies, level, custom)) out = addOrMerge(out, l);
  return out;
}
