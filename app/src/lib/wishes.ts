/**
 * R19 birthday and anniversary wishes: a list each morning of customers whose day it is (only those
 * who agreed to messages, never under 18), each sent with one tap on WhatsApp, with an optional
 * personal coupon. "Automatic": a notification on the owner's phone every morning with the day's
 * wishes, until WhatsApp Business messages or DLT SMS let them go out by themselves.
 */
import { todayISO } from '@invoice/shared';
import { openWhatsApp } from './contact';
import { couponValueText, givePersonalCoupon } from './coupons';
import { canMessage, occasions, type Occasion } from './customerProfile';
import { db, type BusinessSettings, type Offer, type WishSettings } from './db';
import { dateIN } from './format';
import { t } from './i18n';
import { putRecord, type Actor } from './repo';

/** WhatsApp Business messages / DLT SMS from ApnaGalla: wishes sent with nobody tapping. Not yet. */
export const AUTO_WISHES_READY = false;
export const DEFAULT_WISH_TIME = '09:00';

/**
 * Ready messages the seller can pick (one for birthdays, one for anniversaries) and then edit.
 * {name} becomes the customer's first name, {store} the store's name. The text is what the customer
 * gets, so it is the same in every app language; Hindi and Hinglish ones are here for that.
 */
export interface WishTemplate {
  id: string;
  kind: 'birthday' | 'anniversary';
  label: string;
  text: string;
}
export const WISH_TEMPLATES: WishTemplate[] = [
  { id: 'b-warm', kind: 'birthday', label: 'Warm (English)', text: 'Happy birthday, {name}! Wishing you a wonderful year ahead. – {store}' },
  { id: 'b-short', kind: 'birthday', label: 'Short (English)', text: 'Happy birthday {name}! 🎂 Have a great day. – {store}' },
  { id: 'b-family', kind: 'birthday', label: 'Like family (English)', text: 'Dear {name}, many happy returns of the day! Thank you for being a part of the {store} family. Have a lovely birthday! 🎉' },
  { id: 'b-visit', kind: 'birthday', label: 'With an invitation (English)', text: 'Happy birthday, {name}! 🎁 Do drop by {store} this week, we would love to celebrate with you.' },
  { id: 'b-hindi', kind: 'birthday', label: 'हिंदी', text: 'जन्मदिन की हार्दिक शुभकामनाएँ, {name} जी! 🎂 आपका साल खुशियों से भरा रहे। – {store}' },
  { id: 'b-hinglish', kind: 'birthday', label: 'Hinglish', text: 'Janamdin ki dher saari shubhkamnayein, {name} ji! 🎂 Aapka saal khushiyon se bhara rahe. – {store}' },
  { id: 'a-warm', kind: 'anniversary', label: 'Warm (English)', text: 'Happy anniversary, {name}! Wishing you both many happy years together. – {store}' },
  { id: 'a-short', kind: 'anniversary', label: 'Short (English)', text: 'Happy anniversary {name}! 💐 Best wishes from all of us at {store}.' },
  { id: 'a-family', kind: 'anniversary', label: 'Like family (English)', text: 'Dear {name}, happy anniversary to you and your family! Thank you for always choosing {store}. 💐' },
  { id: 'a-hindi', kind: 'anniversary', label: 'हिंदी', text: 'शादी की सालगिरह की हार्दिक शुभकामनाएँ, {name} जी! 💐 आप दोनों का साथ हमेशा बना रहे। – {store}' },
  { id: 'a-hinglish', kind: 'anniversary', label: 'Hinglish', text: 'Shaadi ki saalgirah mubarak ho, {name} ji! 💐 Aap dono ka saath hamesha bana rahe. – {store}' },
];

/** A message with {name} (first name) and {store} filled in. */
export function fillWish(tpl: string, customerName: string, store: string): string {
  const first = customerName.trim().split(/\s+/)[0] || customerName;
  return tpl.replaceAll('{name}', first).replaceAll('{store}', store);
}

export function wishSettings(s: Pick<BusinessSettings, 'wishes'>): WishSettings {
  return { on: s.wishes?.on ?? false, mode: s.wishes?.mode ?? 'tap', time: s.wishes?.time || DEFAULT_WISH_TIME, birthdayText: s.wishes?.birthdayText, anniversaryText: s.wishes?.anniversaryText, coupon: s.wishes?.coupon ?? null };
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
  const text = fillWish(tpl, o.customer.name, store);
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
