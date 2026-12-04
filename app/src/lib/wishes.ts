/**
 * R19 birthday and anniversary wishes: a list each morning of customers whose day it is (only those
 * who agreed to messages, never under 18), each sent with one tap on WhatsApp, with an optional
 * personal coupon. "Automatic" is a setting for later (WhatsApp Business API / DLT SMS).
 */
import { todayISO } from '@invoice/shared';
import { openWhatsApp } from './contact';
import { couponValueText, givePersonalCoupon } from './coupons';
import { canMessage, occasions, type Occasion } from './customerProfile';
import { db, type BusinessSettings, type Offer, type WishSettings } from './db';
import { dateIN } from './format';
import { t } from './i18n';
import { putRecord, type Actor } from './repo';

export const AUTO_WISHES_READY = false;

export function wishSettings(s: Pick<BusinessSettings, 'wishes'>): WishSettings {
  return { on: s.wishes?.on ?? false, mode: s.wishes?.mode ?? 'tap', birthdayText: s.wishes?.birthdayText, anniversaryText: s.wishes?.anniversaryText, coupon: s.wishes?.coupon ?? null };
}

export const defaultBirthdayText = () => t('Happy birthday, {name}! Wishing you a wonderful year ahead. – {store}');
export const defaultAnniversaryText = () => t('Happy anniversary, {name}! Wishing you both many happy years together. – {store}');

export interface WishRow extends Occasion {
  /** Already wished this year. */
  sent: boolean;
}

/** Today's birthdays and anniversaries of customers the shop may message, and how many more have no permission. */
export async function wishesToday(businessId: string, today = todayISO()): Promise<{ rows: WishRow[]; noPermission: number }> {
  const customers = await db.customers.where('businessId').equals(businessId).filter((c) => !c.deleted && (!!c.birthday || !!c.anniversary)).toArray();
  const all = occasions(customers, today, 0);
  const ok = all.filter((o) => canMessage(o.customer, today));
  return {
    rows: ok.map((o) => ({ ...o, sent: (o.customer.wished?.[o.kind] ?? '').slice(0, 4) === today.slice(0, 4) })),
    noPermission: all.length - ok.length,
  };
}

export function wishText(s: WishSettings, store: string, o: Pick<Occasion, 'kind' | 'customer'>, coupon?: Offer | null): string {
  const tpl = (o.kind === 'birthday' ? s.birthdayText : s.anniversaryText)?.trim() || (o.kind === 'birthday' ? defaultBirthdayText() : defaultAnniversaryText());
  const first = o.customer.name.split(' ')[0] || o.customer.name;
  const text = tpl.replaceAll('{name}', first).replaceAll('{store}', store);
  if (!coupon) return text;
  return [text, '', t('A gift from us: {value}. Code {code}, valid till {date}.', { value: couponValueText(coupon), code: coupon.code ?? '', date: coupon.to ? dateIN(coupon.to) : '' })].join('\n');
}

/** Send one wish: make the coupon (if set and the owner sends it), open WhatsApp, remember it was sent this year. */
export async function sendWish(actor: Actor, settings: Pick<BusinessSettings, 'wishes'>, store: string, o: Occasion, today = todayISO(), open = openWhatsApp): Promise<Offer | null> {
  const s = wishSettings(settings);
  if (!canMessage(o.customer, today)) throw new Error(t('This customer has not agreed to messages.'));
  let coupon: Offer | null = null;
  if (s.coupon && s.coupon.value > 0 && actor.role === 'owner') {
    coupon = await givePersonalCoupon(actor, o.customer, { ...s.coupon, name: o.kind === 'birthday' ? t('Birthday gift for {name}', { name: o.customer.name }) : t('Anniversary gift for {name}', { name: o.customer.name }) }, today);
  }
  open(o.customer.phone, wishText(s, store, o, coupon));
  const fresh = (await db.customers.get(o.customer.id)) ?? o.customer;
  await putRecord('customers', actor, { ...fresh, wished: { ...fresh.wished, [o.kind]: today } });
  return coupon;
}
