import { todayISO } from '@invoice/shared';
import { api } from './api';
import { db, type Customer, type Estimate, type Invoice } from './db';
import { addressLines } from './format';
import { khataOf } from './khata';
import { billMoney } from './repo';

/** R13: a bill or a customer's khata as a web link the customer opens and pays by UPI. */

async function storeBits(businessId: string) {
  const p = await db.profiles.get(businessId);
  const upis = await db.upiIds.where('businessId').equals(businessId).filter((u) => !u.deleted).toArray();
  const u = upis.find((x) => x.isDefault) ?? upis[0];
  return {
    store: {
      name: p?.name ?? 'Store',
      phone: p?.phone || undefined,
      address: addressLines(p?.address).join(', ').slice(0, 300) || undefined,
      gstin: p?.taxIdValue || undefined,
    },
    upi: u ? { id: u.upiId, name: u.payeeName || p?.name } : null,
  };
}

export async function billLink(businessId: string, inv: Invoice): Promise<string> {
  const money = await billMoney(inv.id);
  const t = inv.totals;
  const { url } = await api.saveLink(businessId, {
    kind: 'bill',
    refId: inv.id,
    data: {
      ...(await storeBits(businessId)),
      number: inv.number,
      date: inv.date,
      customer: inv.billTo?.customerId ? inv.billTo.name : undefined,
      lines: inv.lines.map((l, i) => ({ name: l.name, qty: l.qty, unit: l.unit, amount: Math.round(t.lines[i]?.amount ?? 0) })),
      subtotal: Math.round(t.taxableAmount),
      tax: Math.round(t.taxTotal),
      total: Math.round(t.grandTotal),
      paid: Math.round(money.paid),
      due: Math.round(money.pending),
    },
  });
  return url;
}

export async function ledgerLink(businessId: string, customer: Customer): Promise<string> {
  const k = await khataOf(businessId, customer);
  const rows = k.rows.slice(-300).map((r) => ({ date: r.date, text: r.label.slice(0, 200), debit: r.amount > 0 ? Math.round(r.amount) : 0, credit: r.amount < 0 ? Math.round(-r.amount) : 0, balance: Math.round(r.balance) }));
  const { url } = await api.saveLink(businessId, {
    kind: 'ledger',
    refId: customer.id,
    data: { ...(await storeBits(businessId)), customer: customer.name, asOn: todayISO(), balance: Math.round(k.balance), rows },
  });
  return url;
}

/** R14: a quotation the client opens and accepts online. */
export async function quoteLink(businessId: string, est: Estimate): Promise<string> {
  const t = est.totals;
  const { url } = await api.saveLink(businessId, {
    kind: 'quote',
    refId: est.id,
    data: {
      ...(await storeBits(businessId)),
      number: est.number,
      date: est.date,
      customer: est.billTo?.name || undefined,
      lines: est.lines.map((l, i) => ({ name: l.name, qty: l.qty, unit: l.unit, amount: Math.round(t.lines[i]?.amount ?? 0) })),
      subtotal: Math.round(t.taxableAmount),
      tax: Math.round(t.taxTotal),
      total: Math.round(t.grandTotal),
      paid: 0,
      due: Math.round(t.grandTotal),
    },
  });
  return url;
}

/** Did the client accept it online? */
export async function quoteAccepted(businessId: string, estId: string): Promise<{ by: string; at: string } | null> {
  const r = await api.linkStatus(businessId, 'quote', estId).catch(() => ({ link: null }));
  return r.link?.acceptedAt ? { by: r.link.acceptedBy ?? '', at: r.link.acceptedAt } : null;
}
