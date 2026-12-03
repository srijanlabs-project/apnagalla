import { db, type Customer, type DocLine, type Invoice } from './db';
import { newId, newInvoiceDraft, putRecord, saveInvoice, type Actor } from './repo';
import { lineFromItem } from '../screens/docs/LineEditor';

/**
 * R14 kirana: a customer's monthly ration list. Saved once (from their last bill), then each month
 * one tap makes the draft bill at today's prices; the shop checks it and saves.
 */
export type RationLine = { itemId?: string | null; name: string; qty: number; unit: string };

export async function lastBillOf(businessId: string, customerId: string): Promise<Invoice | undefined> {
  const bills = await db.invoices
    .where('billTo.customerId')
    .equals(customerId)
    .filter((i) => i.businessId === businessId && i.status === 'saved' && !i.deleted)
    .toArray();
  return bills.sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0];
}

export async function saveRationFromLastBill(actor: Actor, c: Customer): Promise<number> {
  const last = await lastBillOf(actor.businessId, c.id);
  if (!last) return 0;
  const list: RationLine[] = last.lines.map((l) => ({ itemId: l.itemId ?? null, name: l.name, qty: l.qty, unit: l.unit }));
  await putRecord('customers', actor, { ...c, monthlyList: list });
  return list.length;
}

/** Draft bill of the monthly list at today's prices (the customer's own price level). */
export async function billRation(actor: Actor, c: Customer): Promise<Invoice> {
  const list = c.monthlyList ?? [];
  const lines: DocLine[] = [];
  for (const r of list) {
    const it = r.itemId ? await db.items.get(r.itemId) : undefined;
    lines.push(it && !it.deleted ? { ...lineFromItem(it, c.priceLevel, c.itemPrices), qty: r.qty } : { id: newId(), name: r.name, qty: r.qty, unit: r.unit, rate: 0, rateIncludesTax: true, taxPct: 0 });
  }
  const draft = await newInvoiceDraft(actor);
  return saveInvoice(actor, { ...draft, billTo: { customerId: c.id, name: c.name, address: c.billingAddress ?? {} }, lines, notes: 'Monthly list' }, { finalize: false });
}
