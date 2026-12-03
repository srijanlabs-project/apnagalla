import type { DesignSettings } from './db';
import { t } from './i18n';

/** R14: a ready bill design for each kind of shop (template, colour, paper and columns). */
export interface DesignPreset {
  id: string;
  label: () => string;
  apply: (d: DesignSettings) => DesignSettings;
}

const withShow = (d: DesignSettings, show: Partial<DesignSettings['show']>, rest: Partial<DesignSettings>): DesignSettings => ({ ...d, ...rest, show: { ...d.show, ...show } });

export const DESIGN_PRESETS: DesignPreset[] = [
  { id: 'kirana', label: () => t('Kirana / general store'), apply: (d) => withShow(d, { mrpColumn: true, discountColumn: true, taxColumn: false, itemDescription: false, upiQr: true, signature: false }, { template: 'minimal', paper: 'A5', color: '#1c6b4f' }) },
  { id: 'pharmacy', label: () => t('Medical store (batch, expiry, MRP)'), apply: (d) => withShow(d, { mrpColumn: true, taxColumn: true, unitColumn: true, itemDescription: false, upiQr: true, signature: true, terms: true }, { template: 'classic', paper: 'A5', color: '#0f5c8a' }) },
  { id: 'garments', label: () => t('Garments and footwear'), apply: (d) => withShow(d, { mrpColumn: true, discountColumn: true, unitColumn: false, taxColumn: false, terms: true, upiQr: true }, { template: 'modern', paper: 'A5', color: '#8a1c5a' }) },
  { id: 'electronics', label: () => t('Electronics and mobiles (IMEI, warranty)'), apply: (d) => withShow(d, { taxColumn: true, unitColumn: false, itemDescription: true, terms: true, signature: true, amountInWords: true }, { template: 'classic', paper: 'A4', color: '#2b3a67' }) },
  { id: 'hardware', label: () => t('Hardware, paint and building material'), apply: (d) => withShow(d, { taxColumn: true, unitColumn: true, discountColumn: true, shipTo: true, amountInWords: true, bankDetails: true }, { template: 'classic', paper: 'A4', color: '#7a4a12' }) },
  { id: 'wholesale', label: () => t('Wholesale and distribution'), apply: (d) => withShow(d, { taxColumn: true, unitColumn: true, discountColumn: true, shipTo: true, bankDetails: true, amountInWords: true, signature: true }, { template: 'classic', paper: 'A4', color: '#333333' }) },
  { id: 'services', label: () => t('Services, contractors and freelancers'), apply: (d) => withShow(d, { itemDescription: true, unitColumn: false, mrpColumn: false, bankDetails: true, upiQr: true, terms: true, signature: true, amountInWords: true }, { template: 'modern', paper: 'A4', color: '#4b2a8a' }) },
];
