import { IonButton, IonChip, IonIcon, IonLabel, IonSpinner } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { closeCircle, pricetagOutline } from 'ionicons/icons';
import { useEffect, useState } from 'react';
import { applyCoupon, couponValueText, couponsFor, releaseCoupon } from '../lib/coupons';
import { db, type Invoice } from '../lib/db';
import { t } from '../lib/i18n';
import { TextField } from './Fields';

export type CouponPatch = Pick<Invoice, 'coupon' | 'couponCheck' | 'couponBy' | 'couponProblem'>;

interface Props {
  businessId: string;
  value?: string | null;
  check?: Invoice['couponCheck'];
  date?: string;
  invoiceId: string;
  customerId?: string | null;
  userName: string;
  onChange: (p: CouponPatch) => void;
}

/** This customer's own unused coupons, offered with one tap when they are chosen on the bill. */
export function PersonalCouponHint({ businessId, customerId, value, date, onPick }: { businessId: string; customerId?: string | null; value?: string | null; date?: string; onPick: (code: string) => void }) {
  const mine = useLiveQuery(() => couponsFor(businessId, customerId, date), [businessId, customerId, date]);
  if (value || !mine?.length) return null;
  return (
    <div className="coupon-hint">
      {mine.map((o) => (
        <IonChip key={o.id} color="success" outline onClick={() => onPick(o.code!)}>
          <IonIcon icon={pricetagOutline} />
          <IonLabel>{t('Their coupon {code}: {value} · Apply', { code: o.code ?? '', value: couponValueText(o) })}</IonLabel>
        </IonChip>
      ))}
    </div>
  );
}

/** Type a coupon code on a bill; the offer then applies itself. Online, the server checks and holds it. */
export default function CouponField({ businessId, value, check, date, invoiceId, customerId, userName, onChange }: Props) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A personal coupon leaves the bill when the customer is changed to someone else.
  const owner = useLiveQuery(async () => (value ? ((await db.offers.where('businessId').equals(businessId).toArray()).find((o) => !o.deleted && o.code?.toUpperCase() === value.toUpperCase())?.customerId ?? null) : null), [businessId, value]);
  useEffect(() => {
    if (value && owner && owner !== customerId) {
      releaseCoupon(businessId, value, invoiceId);
      onChange({ coupon: null, couponCheck: null, couponBy: null, couponProblem: null });
      setMsg(t('Coupon {code} was for another customer, so it was taken off.', { code: value }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, owner, customerId]);

  async function apply(raw: string) {
    setBusy(true);
    try {
      const r = await applyCoupon({ businessId, code: raw, invoiceId, customerId, date });
      if (r.ok) {
        onChange({ coupon: r.code, couponCheck: r.check, couponBy: userName, couponProblem: null });
        setCode('');
        setMsg(null);
      } else setMsg(r.reason);
    } finally {
      setBusy(false);
    }
  }

  if (value)
    return (
      <>
        <IonChip
          color="success"
          onClick={() => {
            releaseCoupon(businessId, value, invoiceId);
            onChange({ coupon: null, couponCheck: null, couponBy: null, couponProblem: null });
          }}
        >
          <IonIcon icon={pricetagOutline} />
          <IonLabel>{t('Coupon {code}', { code: value })}</IonLabel>
          <IonIcon icon={closeCircle} />
        </IonChip>
        {check === 'offline' && <p className="section-note">{t('Not checked (no internet). It will be checked when the phone is back online.')}</p>}
      </>
    );
  return (
    <>
      <PersonalCouponHint businessId={businessId} customerId={customerId} value={value} date={date} onPick={(c) => void apply(c)} />
      <div className="search-row">
        <TextField label={t('Coupon code')} value={code} onChange={(v) => (setCode(v.toUpperCase()), setMsg(null))} autocapitalize="characters" />
        <IonButton fill="clear" disabled={!code.trim() || busy} onClick={() => void apply(code)}>
          {busy ? <IonSpinner name="dots" /> : t('Apply')}
        </IonButton>
      </div>
      {busy && <p className="section-note">{t('Checking the coupon…')}</p>}
      {msg && <p className="section-note text-danger">{msg}</p>}
    </>
  );
}
