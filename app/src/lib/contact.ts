import { formatDateIN } from '@invoice/shared';
import type { BusinessSettings, Invoice } from './db';

/** "98999 17174" or "+91 98999 17174" → "919899917174" (wa.me wants the country code). */
export function waNumber(phone: string | null | undefined): string {
  const d = (phone ?? '').replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
}

/** Opens the phone's dialer. */
export function callPhone(phone: string): void {
  window.location.href = `tel:${phone.replace(/[^\d+]/g, '')}`;
}

/** Opens WhatsApp to this number, with a message when given. */
export function openWhatsApp(phone: string | null | undefined, text = ''): void {
  window.open(`https://wa.me/${waNumber(phone)}${text ? `?text=${encodeURIComponent(text)}` : ''}`, '_blank');
}

/** The shop's payment-reminder message for one bill (its template from Invoice settings). */
export function billReminderText(settings: Pick<BusinessSettings, 'reminderTemplate'>, storeName: string, inv: Pick<Invoice, 'billTo' | 'number' | 'date'>, pending: number): string {
  return settings.reminderTemplate
    .replaceAll('{name}', inv.billTo?.name ?? '')
    .replaceAll('{pending}', (pending / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 }))
    .replaceAll('{number}', inv.number)
    .replaceAll('{date}', formatDateIN(inv.date))
    .replaceAll('{business}', storeName);
}
