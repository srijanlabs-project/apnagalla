import { Capacitor, registerPlugin } from '@capacitor/core';
import { db, type Customer, type Invoice } from './db';
import { receiveKhataPayment, receivables } from './khata';
import { buildLedger, moneyOf } from './ledger';
import { recordPayments, type Actor } from './repo';

/**
 * R13 UPI auto-match. A "money received" message (from the phone's UPI / soundbox / bank app
 * notifications on Android, or pasted) is read for amount, payer and reference, then matched to
 * open bills and khata balances of the same amount. The shop taps to confirm: nothing is recorded
 * on its own.
 */

export interface UpiMessage {
  id: string;
  app?: string;
  text: string;
  at: number;
}

export interface UpiParsed {
  amount: number; // paise
  payer: string | null;
  reference: string | null;
}

export function parseUpiText(text: string): UpiParsed | null {
  const t = text.replace(/\s+/g, ' ');
  const m = /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i.exec(t);
  if (!m) return null;
  const amount = Math.round(Number(m[1]!.replace(/,/g, '')) * 100);
  if (!(amount > 0)) return null;
  const payer =
    /\bfrom\s+([A-Za-z][A-Za-z .]{1,40}?)(?=\s+(?:on|via|to|ref|upi|for|in)\b|[.,]|$)/i.exec(t)?.[1] ??
    /^([A-Za-z][A-Za-z .]{1,40}?)\s+(?:has\s+)?(?:sent|paid)\b/i.exec(t)?.[1] ??
    null;
  const reference = /(?:ref(?:erence)?\.?\s*(?:no\.?|number)?|utr|rrn|txn\s*id)\s*[:#-]?\s*([A-Za-z0-9]{8,22})/i.exec(t)?.[1] ?? /\b(\d{12})\b/.exec(t)?.[1] ?? null;
  return { amount, payer: payer?.trim() || null, reference };
}

export type UpiCandidate =
  | { kind: 'bill'; invoice: Invoice; pending: number; score: number; label: string }
  | { kind: 'khata'; customer: Customer; balance: number; score: number; label: string };

const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
const nameScore = (payer: string | null, name: string | undefined) => {
  if (!payer || !name) return 0;
  const a = new Set(words(payer));
  return words(name).some((w) => a.has(w)) ? 30 : 0;
};

/** Open bills with exactly this much to pay, and customers who owe exactly this much; best first. */
export async function upiCandidates(businessId: string, p: UpiParsed, at = Date.now()): Promise<UpiCandidate[]> {
  const day = new Date(at).toISOString().slice(0, 10);
  const [invoices, notes, pays] = await Promise.all([
    db.invoices.where('businessId').equals(businessId).filter((i) => i.status === 'saved' && !i.deleted).toArray(),
    db.creditNotes.where('businessId').equals(businessId).filter((n) => n.status === 'saved' && !n.deleted).toArray(),
    db.payments.where('businessId').equals(businessId).filter((x) => !x.deleted).toArray(),
  ]);
  if (p.reference && pays.some((x) => x.reference === p.reference && !x.voidedAt)) return []; // already recorded
  const ledger = buildLedger(pays, notes);
  const out: UpiCandidate[] = [];
  for (const inv of invoices) {
    const pending = moneyOf(inv, ledger).pending;
    if (pending !== p.amount) continue;
    const near = Math.abs(Date.parse(`${inv.date}T12:00:00`) - at) / 86_400_000;
    out.push({ kind: 'bill', invoice: inv, pending, score: 50 + (inv.date === day ? 20 : near < 3 ? 10 : 0) + nameScore(p.payer, inv.billTo?.name), label: `${inv.number} · ${inv.billTo?.name ?? ''}` });
  }
  for (const r of await receivables(businessId)) {
    if (r.balance !== p.amount) continue;
    out.push({ kind: 'khata', customer: r.customer, balance: r.balance, score: 40 + nameScore(p.payer, r.customer.name), label: r.customer.name });
  }
  // A payer name alone (amount not matching a bill) still suggests that customer's khata.
  if (p.payer && !out.length) {
    for (const r of await receivables(businessId)) {
      const s = nameScore(p.payer, r.customer.name);
      if (s) out.push({ kind: 'khata', customer: r.customer, balance: r.balance, score: s, label: r.customer.name });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}

/** The shop confirmed: record the UPI money on that bill or khata (with the UPI reference). */
export async function confirmUpi(actor: Actor, c: UpiCandidate, p: UpiParsed, date: string): Promise<void> {
  const reference = p.reference ?? undefined;
  const note = p.payer ? `UPI from ${p.payer}` : 'UPI (matched)';
  if (c.kind === 'bill') await recordPayments(actor, c.invoice.id, [{ amount: p.amount, mode: 'upi', reference, note }], { date });
  else await receiveKhataPayment(actor, c.customer, { amount: p.amount, mode: 'upi', date, reference, note });
}

/* ---------- Android notification inbox ---------- */

interface UpiInboxPlugin {
  status(): Promise<{ enabled: boolean; available?: boolean }>;
  openSettings(): Promise<void>;
  list(): Promise<{ items: UpiMessage[] }>;
  remove(o: { ids: string[] }): Promise<void>;
}
const Inbox = registerPlugin<UpiInboxPlugin>('UpiInbox');
export const inboxAvailable = () => Capacitor.getPlatform() === 'android';

export const upiInbox = {
  /** available is false off Android and in the website APK, which has no notification listener. */
  status: async (): Promise<{ enabled: boolean; available: boolean }> => {
    if (!inboxAvailable()) return { enabled: false, available: false };
    const r = await Inbox.status().catch(() => ({ enabled: false, available: false }));
    return { enabled: r.enabled, available: r.available !== false };
  },
  openSettings: () => Inbox.openSettings(),
  list: async (): Promise<UpiMessage[]> => (inboxAvailable() ? ((await Inbox.list().catch(() => ({ items: [] }))).items ?? []) : []),
  remove: async (ids: string[]) => {
    if (inboxAvailable()) await Inbox.remove({ ids }).catch(() => undefined);
  },
};
