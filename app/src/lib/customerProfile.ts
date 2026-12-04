/**
 * R19 customer profile: birthday, anniversary and message permission, and the figures worked out
 * from their bills (first visit, how often they come, average bill).
 */
import { addDaysISO, todayISO } from '@invoice/shared';
import { db, type Customer, type CustomerConsent } from './db';
import { daysBetween } from './desktopHome';
import { t } from './i18n';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "MM-DD" or "YYYY-MM-DD" → its parts; null when it is not a real day. */
export function parseDay(v: string | null | undefined): { year: number | null; month: number; day: number } | null {
  const m = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(v ?? '');
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  const year = m[1] ? Number(m[1]) : null;
  if (month < 1 || month > 12 || day < 1) return null;
  const max = new Date(Date.UTC(year ?? 2024, month, 0)).getUTCDate(); // 2024: 29 Feb allowed without a year
  return day > max ? null : { year, month, day };
}

export function makeDay(day: number | null, month: number | null, year: number | null): string | null {
  if (!day || !month) return null;
  const v = `${year ? `${year}-` : ''}${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return parseDay(v) ? v : null;
}

/** "12 Mar" or "12 Mar 1988". */
export function dayText(v: string | null | undefined): string {
  const p = parseDay(v);
  if (!p) return '';
  return `${p.day} ${t(MONTHS[p.month - 1])}${p.year ? ` ${p.year}` : ''}`;
}

/** The next time this day comes round, on or after `today` (29 Feb falls on 28 Feb in other years). */
export function nextDate(v: string | null | undefined, today = todayISO()): string | null {
  const p = parseDay(v);
  if (!p) return null;
  const y = Number(today.slice(0, 4));
  for (const year of [y, y + 1]) {
    const last = new Date(Date.UTC(year, p.month, 0)).getUTCDate();
    const iso = `${year}-${String(p.month).padStart(2, '0')}-${String(Math.min(p.day, last)).padStart(2, '0')}`;
    if (iso >= today) return iso;
  }
  return null;
}

/** Age on `today` when the birth year is known. */
export function ageOn(v: string | null | undefined, today = todayISO()): number | null {
  const p = parseDay(v);
  if (!p?.year) return null;
  const y = Number(today.slice(0, 4));
  const md = today.slice(5);
  return y - p.year - (md < `${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}` ? 1 : 0);
}

/** Under 18: marked so, or the birth year says so. */
export function isMinor(c: Pick<Customer, 'minor' | 'birthday'>, today = todayISO()): boolean {
  if (c.minor) return true;
  const age = ageOn(c.birthday, today);
  return age != null && age < 18;
}

/** May the shop send this customer offers and wishes? Only with their permission, a mobile number, and never under 18. */
export function canMessage(c: Pick<Customer, 'phone' | 'consent' | 'minor' | 'birthday' | 'deleted'>, today = todayISO()): boolean {
  return !c.deleted && !!c.phone && !!c.consent && (c.consent.whatsapp || c.consent.sms) && !isMinor(c, today);
}

export function newConsent(whatsapp: boolean, sms: boolean, byName: string, at = new Date().toISOString()): CustomerConsent | null {
  return whatsapp || sms ? { whatsapp, sms, at, byName } : null;
}

export const genderLabel = (g: Customer['gender']): string =>
  g === 'female' ? t('Female') : g === 'male' ? t('Male') : g === 'other' ? t('Other') : g === 'unsaid' ? t('Prefer not to say') : '';

/** Tags typed as "regular, veg, near school" → unique, trimmed. */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 20);
}

export interface CustomerStats {
  bills: number;
  spent: number;
  average: number;
  first: string | null;
  last: string | null;
  /** Usual days between visits (null with fewer than 3 visits). */
  every: number | null;
  /** Their most bought items (by amount). */
  top: { name: string; amount: number }[];
}

export async function customerStats(businessId: string, customerId: string): Promise<CustomerStats> {
  const bills = (await db.invoices.where('billTo.customerId').equals(customerId).toArray()).filter((i) => i.businessId === businessId && i.status === 'saved' && !i.deleted).sort((a, b) => a.date.localeCompare(b.date));
  const spent = bills.reduce((a, b) => a + b.totals.grandTotal, 0);
  const days = [...new Set(bills.map((b) => b.date))];
  const by = new Map<string, number>();
  for (const b of bills) b.lines.forEach((l, k) => by.set(l.name, (by.get(l.name) ?? 0) + (b.totals.lines[k]?.amount ?? 0)));
  return {
    bills: bills.length,
    spent,
    average: bills.length ? Math.round(spent / bills.length) : 0,
    first: days[0] ?? null,
    last: days.at(-1) ?? null,
    every: days.length >= 3 ? Math.max(1, Math.round(daysBetween(days[0], days.at(-1)!) / (days.length - 1))) : null,
    top: [...by.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount).slice(0, 5),
  };
}

export interface Occasion {
  customer: Customer;
  kind: 'birthday' | 'anniversary';
  date: string;
  /** Days from today (0 = today). */
  inDays: number;
  /** The year it turns (birthdays with a year). */
  age: number | null;
}

/** Birthdays and anniversaries from `today` up to `days` ahead, of everyone (permission is checked where it is sent). */
export function occasions(customers: Customer[], today = todayISO(), days = 0): Occasion[] {
  const until = addDaysISO(today, days);
  const out: Occasion[] = [];
  for (const c of customers) {
    if (c.deleted) continue;
    for (const kind of ['birthday', 'anniversary'] as const) {
      const date = nextDate(c[kind], today);
      if (!date || date > until) continue;
      const p = parseDay(c[kind]);
      out.push({ customer: c, kind, date, inDays: daysBetween(today, date), age: kind === 'birthday' && p?.year ? Number(date.slice(0, 4)) - p.year : null });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.customer.name.localeCompare(b.customer.name));
}
