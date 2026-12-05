import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { DB } from '../db/client';
import { sharedLinks } from '../db/schema';

/** R13: bills and khata statements customers open in a browser (and pay by UPI). */

const store = z.object({ name: z.string().max(120), phone: z.string().max(20).optional(), address: z.string().max(300).optional(), gstin: z.string().max(20).optional() });
const upi = z.object({ id: z.string().max(80), name: z.string().max(120).optional() }).nullable().optional();

export const billLinkData = z.object({
  store,
  upi,
  number: z.string().max(40),
  date: z.string().max(10),
  customer: z.string().max(120).optional(),
  lines: z.array(z.object({ name: z.string().max(200), qty: z.number(), unit: z.string().max(20), amount: z.number().int() })).max(500),
  subtotal: z.number().int(),
  tax: z.number().int(),
  total: z.number().int(),
  paid: z.number().int(),
  due: z.number().int(),
});

export const ledgerLinkData = z.object({
  store,
  upi,
  customer: z.string().max(120),
  asOn: z.string().max(10),
  balance: z.number().int(),
  rows: z.array(z.object({ date: z.string().max(10), text: z.string().max(200), debit: z.number().int(), credit: z.number().int(), balance: z.number().int() })).max(2000),
});

export const linkBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bill'), refId: z.string().min(1).max(80), data: billLinkData }),
  // R14: an estimate / quotation the client accepts online.
  z.object({ kind: z.literal('quote'), refId: z.string().min(1).max(80), data: billLinkData.extend({ validTill: z.string().max(10).optional() }) }),
  z.object({ kind: z.literal('ledger'), refId: z.string().min(1).max(80), data: ledgerLinkData }),
]);
export type LinkBody = z.infer<typeof linkBody>;

const DAYS = 180;

export class LinkService {
  constructor(private readonly db: DB) {}

  /** The same bill or customer keeps its link; the snapshot inside is refreshed. */
  async save(businessId: string, b: LinkBody): Promise<string> {
    const expiresAt = new Date(Date.now() + DAYS * 86_400_000);
    const [old] = await this.db
      .select({ token: sharedLinks.token })
      .from(sharedLinks)
      .where(and(eq(sharedLinks.businessId, businessId), eq(sharedLinks.kind, b.kind), eq(sharedLinks.refId, b.refId)));
    if (old) {
      const [cur] = await this.db.select({ data: sharedLinks.data }).from(sharedLinks).where(eq(sharedLinks.token, old.token));
      // A refreshed quotation keeps the client's acceptance.
      const keep = cur?.data.acceptedAt ? { acceptedAt: cur.data.acceptedAt, acceptedBy: cur.data.acceptedBy } : {};
      await this.db.update(sharedLinks).set({ data: { ...b.data, ...keep }, updatedAt: new Date(), expiresAt }).where(eq(sharedLinks.token, old.token));
      return old.token;
    }
    const token = randomBytes(12).toString('base64url');
    await this.db.insert(sharedLinks).values({ token, businessId, kind: b.kind, refId: b.refId, data: b.data, expiresAt });
    return token;
  }

  /** R14: the client accepts a quotation. The first acceptance stays. */
  /** Null when the link can't be accepted; `first` is false when it was already accepted. */
  async accept(token: string, name: string): Promise<{ first: boolean; businessId: string; number: string } | null> {
    const [row] = await this.db.select().from(sharedLinks).where(eq(sharedLinks.token, token));
    if (!row || row.kind !== 'quote' || row.expiresAt < new Date()) return null;
    const first = !row.data.acceptedAt;
    if (first) await this.db.update(sharedLinks).set({ data: { ...row.data, acceptedAt: new Date().toISOString(), acceptedBy: name.slice(0, 80) } }).where(eq(sharedLinks.token, token));
    return { first, businessId: row.businessId, number: String(row.data.number ?? '') };
  }

  async status(businessId: string, kind: string, refId: string): Promise<{ acceptedAt: string | null; acceptedBy: string | null; views: number } | null> {
    const [row] = await this.db
      .select()
      .from(sharedLinks)
      .where(and(eq(sharedLinks.businessId, businessId), eq(sharedLinks.kind, kind), eq(sharedLinks.refId, refId)));
    if (!row) return null;
    return { acceptedAt: (row.data.acceptedAt as string) ?? null, acceptedBy: (row.data.acceptedBy as string) ?? null, views: row.views };
  }

  async open(token: string): Promise<{ kind: string; data: Record<string, unknown>; updatedAt: Date } | null> {
    if (!/^[\w-]{10,40}$/.test(token)) return null;
    const [row] = await this.db.select().from(sharedLinks).where(eq(sharedLinks.token, token));
    if (!row || row.expiresAt < new Date()) return null;
    await this.db.update(sharedLinks).set({ views: sql`${sharedLinks.views} + 1` }).where(eq(sharedLinks.token, token));
    return { kind: row.kind, data: row.data, updatedAt: row.updatedAt };
  }
}

/* ---------- the page ---------- */

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const rs = (p: number) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const upiLink = (u: { id: string; name?: string }, amount: number, note: string) =>
  `upi://pay?pa=${encodeURIComponent(u.id)}&pn=${encodeURIComponent(u.name ?? '')}&am=${(amount / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note.slice(0, 50))}`;

const STYLE = `:root{--a:#1c6b4f;--bg:#f6f7f5;--fg:#1c211f;--mut:#5d6763;--line:#e1e5e2;--card:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#121614;--fg:#e6ebe8;--mut:#9aa5a0;--line:#2b3330;--card:#1a1f1d;--a:#5cc79c}}
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:640px;margin:0 auto;padding:16px}h1{font-size:20px;margin:0}small,.mut{color:var(--mut)}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin:12px 0}
table{width:100%;border-collapse:collapse}td,th{padding:6px 4px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
td.n,th.n{text-align:right;white-space:nowrap}.tot td{font-weight:700;border:0}
.pay{display:block;text-align:center;background:var(--a);color:#fff;text-decoration:none;font-weight:700;padding:14px;border-radius:10px;margin:12px 0}
.due{font-size:24px;font-weight:800}footer{text-align:center;color:var(--mut);font-size:12px;margin:24px 0}footer a{color:var(--mut)}
.qr{width:220px;max-width:70%;margin:8px auto;background:#fff;padding:8px;border-radius:8px}.qr svg{display:block;width:100%;height:auto}
@media print{.pay{display:none}}`;

function shell(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}<footer>Made with <a href="/">ApnaGalla</a></footer></main></body></html>`;
}

function head(s: z.infer<typeof store>): string {
  return `<h1>${esc(s.name)}</h1><small>${[s.address, s.phone, s.gstin && `GSTIN ${s.gstin}`].filter(Boolean).map(esc).join(' · ')}</small>`;
}

export function renderLink(kind: string, data: Record<string, unknown>, updatedAt: Date, token = ''): string {
  if (kind === 'quote') {
    const q = billLinkData.extend({ validTill: z.string().optional() }).parse(data);
    const lines = q.lines.map((l) => `<tr><td>${esc(l.name)}<br><small>${esc(l.qty)} ${esc(l.unit)}</small></td><td class="n">${rs(l.amount)}</td></tr>`).join('');
    const acceptedAt = data.acceptedAt as string | undefined;
    const accept = acceptedAt
      ? `<div class="card"><b>Accepted</b> by ${esc(data.acceptedBy)} on ${esc(acceptedAt.slice(0, 10))}. Thank you!</div>`
      : `<form class="card" method="post" action="/p/${esc(token)}/accept"><label>Your name<br><input name="name" required maxlength="80" style="width:100%;padding:10px;font-size:16px;margin:6px 0 10px"></label><button class="pay" style="width:100%;border:0;font-size:16px" type="submit">Accept this quotation</button></form>`;
    return shell(`Quotation ${q.number} · ${q.store.name}`, `${head(q.store)}
<div class="card"><b>Quotation ${esc(q.number)}</b> <span class="mut">· ${esc(q.date)}${q.customer ? ` · ${esc(q.customer)}` : ''}${q.validTill ? ` · valid till ${esc(q.validTill)}` : ''}</span>
<table><tbody>${lines}</tbody><tfoot>${q.tax ? `<tr><td class="mut">GST</td><td class="n">${rs(q.tax)}</td></tr>` : ''}<tr class="tot"><td>Total</td><td class="n">${rs(q.total)}</td></tr></tfoot></table></div>${accept}`);
  }
  if (kind === 'bill') {
    const b = billLinkData.parse(data);
    const lines = b.lines.map((l) => `<tr><td>${esc(l.name)}<br><small>${esc(l.qty)} ${esc(l.unit)}</small></td><td class="n">${rs(l.amount)}</td></tr>`).join('');
    const pay = b.upi && b.due > 0 ? `<a class="pay" href="${esc(upiLink(b.upi, b.due, `Bill ${b.number}`))}">Pay ${rs(b.due)} by UPI</a>` : '';
    return shell(`Bill ${b.number} · ${b.store.name}`, `${head(b.store)}
<div class="card"><b>Bill ${esc(b.number)}</b> <span class="mut">· ${esc(b.date)}${b.customer ? ` · ${esc(b.customer)}` : ''}</span>
<table><tbody>${lines}</tbody><tfoot>
${b.tax ? `<tr><td class="mut">Before tax</td><td class="n">${rs(b.subtotal)}</td></tr><tr><td class="mut">GST</td><td class="n">${rs(b.tax)}</td></tr>` : ''}
<tr class="tot"><td>Total</td><td class="n">${rs(b.total)}</td></tr>
${b.paid ? `<tr><td class="mut">Paid</td><td class="n">${rs(b.paid)}</td></tr>` : ''}
</tfoot></table></div>
${b.due > 0 ? `<div class="card">To pay <div class="due">${rs(b.due)}</div></div>${pay}` : '<div class="card"><b>Paid in full. Thank you!</b></div>'}`);
  }
  const l = ledgerLinkData.parse(data);
  const rows = l.rows
    .map((r) => `<tr><td>${esc(r.date)}<br><small>${esc(r.text)}</small></td><td class="n">${r.debit ? rs(r.debit) : ''}</td><td class="n">${r.credit ? rs(r.credit) : ''}</td><td class="n">${rs(r.balance)}</td></tr>`)
    .join('');
  const pay = l.upi && l.balance > 0 ? `<a class="pay" href="${esc(upiLink(l.upi, l.balance, `Khata ${l.customer}`))}">Pay ${rs(l.balance)} by UPI</a>` : '';
  return shell(`${l.customer} · ${l.store.name}`, `${head(l.store)}
<div class="card"><b>${esc(l.customer)}</b> <span class="mut">· account as on ${esc(l.asOn)} (updated ${esc(updatedAt.toISOString().slice(0, 10))})</span>
<div class="due">${l.balance > 0 ? `${rs(l.balance)} to pay` : l.balance < 0 ? `${rs(-l.balance)} advance` : 'All clear'}</div></div>${pay}
<div class="card"><table><thead><tr><th>Date</th><th class="n">Bill</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>${rows}</tbody></table></div>`);
}

/**
 * /upi?pa=&pn=&am=&tn= : WhatsApp and SMS make only https links clickable, not upi://.
 * Reminders link here; the button opens the customer's UPI app with the amount filled in, and the
 * QR (same request) can be scanned from another phone or from a screenshot.
 * Null when the query isn't a sensible UPI request.
 */
export async function upiPage(q: Record<string, unknown>): Promise<string | null> {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const pa = str(q.pa, 80);
  const am = Number(str(q.am, 12));
  if (!/^[\w.-]{2,}@[\w.-]{2,}$/.test(pa) || !Number.isFinite(am) || am <= 0 || am > 10_000_000) return null;
  const pn = str(q.pn, 120);
  const tn = str(q.tn, 50) || pn;
  const amount = Math.round(am * 100);
  const link = upiLink({ id: pa, name: pn }, amount, tn);
  const qr = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return shell(
    `Pay ${rs(amount)}${pn ? ` · ${pn}` : ''}`,
    `<h1>${esc(pn || pa)}</h1>
<div class="card"><span class="mut">Amount to pay</span><div class="due">${rs(amount)}</div>
<a class="pay" href="${esc(link)}">Pay ${rs(amount)} by UPI</a>
<div class="qr" role="img" aria-label="UPI QR for ${rs(amount)}">${qr}</div><p class="mut" style="text-align:center;margin:0 0 8px">Or scan this QR with any UPI app</p>
<small class="mut">Opens Google Pay, PhonePe, Paytm or your bank's UPI app. If nothing opens, pay to UPI ID <b>${esc(pa)}</b>.</small></div>`,
  );
}

export function linkGone(): string {
  return shell('Link not found', '<h1>This link has expired</h1><p class="mut">Please ask the shop to send it again.</p>');
}
