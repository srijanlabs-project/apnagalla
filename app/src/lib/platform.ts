import { Capacitor } from '@capacitor/core';
import type { ClientKind } from '@invoice/shared';
import { t } from './i18n';

/**
 * The Android app is a 'mobile' login (one phone at a time); the browser is a 'web' login.
 * In local development only, VITE_DEV_CLIENT_KIND=mobile makes a browser act as the phone app,
 * so phone-only flows (invoices, credit notes) can be tested in a browser.
 */
export const CLIENT_KIND: ClientKind =
  Capacitor.isNativePlatform() || (import.meta.env.DEV && import.meta.env.VITE_DEV_CLIENT_KIND === 'mobile') ? 'mobile' : 'web';

/**
 * Invoices, sales and credit notes are made on the phone and on the web alike (same permissions).
 * Kept as a switch so a build could still turn web invoicing off.
 */
export const CAN_CREATE_INVOICES = CLIENT_KIND === 'mobile' || import.meta.env.VITE_ALLOW_WEB_INVOICING !== 'false';

export const webInvoiceNote = (): string => t('Invoices are created in the ApnaGalla phone app. On the web you can view, share and record payments.');
