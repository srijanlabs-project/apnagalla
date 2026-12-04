import { IonButton, IonContent, IonHeader, IonModal, IonTitle, IonToolbar, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useBusiness } from '../lib/business';
import { openWhatsApp } from '../lib/contact';
import { couponMessage, couponValueText, givePersonalCoupon, personalCoupons, type CouponState } from '../lib/coupons';
import { canMessage } from '../lib/customerProfile';
import type { Customer, Offer } from '../lib/db';
import { dateIN } from '../lib/format';
import { t } from '../lib/i18n';
import { MoneyField, NumberField, SelectField } from './Fields';

const stateText: Record<CouponState, () => string> = {
  unused: () => t('Not used yet'),
  used: () => t('Used'),
  expired: () => t('Expired'),
  off: () => t('Switched off'),
};

/** Customer page → Profile: their personal coupons, and "Give a coupon" (one use, this customer only). */
export default function PersonalCoupons({ c }: { c: Customer }) {
  const { actor, isOwner, profile } = useBusiness();
  const [toast] = useIonToast();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'amount' | 'percent'>('amount');
  const [amount, setAmount] = useState<number | null>(10000);
  const [pct, setPct] = useState<number | null>(10);
  const [minBill, setMinBill] = useState<number | null>(null);
  const [days, setDays] = useState<number | null>(15);
  const list = useLiveQuery(() => personalCoupons(actor.businessId, c.id), [actor.businessId, c.id]);
  const mayGive = isOwner; // offers sync from the owner only
  const mayMessage = canMessage(c);

  function send(o: Offer) {
    if (!mayMessage) {
      void toast({ message: t('This customer has not agreed to offers yet. Read the code out to them, or record their permission in Edit.'), duration: 3500 });
      return;
    }
    openWhatsApp(c.phone, couponMessage(profile.name, c, o));
  }

  async function give() {
    try {
      const o = await givePersonalCoupon(actor, c, { kind, value: kind === 'amount' ? (amount ?? 0) : (pct ?? 0), minBill, days: days ?? 15 });
      setOpen(false);
      void toast({ message: t('Coupon {code} made for {name}', { code: o.code ?? '', name: c.name }), duration: 2500, color: 'success' });
      if (mayMessage) send(o);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
    }
  }

  return (
    <div className="personal-coupons">
      <h3 className="section-title">{t('Personal coupons')}</h3>
      {!c.phone ? (
        <p className="section-note">{t('Personal coupons are only for customers with a mobile number.')}</p>
      ) : (
        <>
          {(list ?? []).length === 0 && <p className="section-note">{t('None yet. A personal coupon works once, only on this customer’s bill.')}</p>}
          {(list ?? []).map(({ offer, state, usedOn }) => (
            <div key={offer.id} className="coupon-row">
              <span>
                <b>{offer.code}</b> · {couponValueText(offer)}
                <small className="dh-sub">
                  {stateText[state]()}
                  {usedOn ? ` · ${t('bill {no}, {date}', { no: usedOn.number, date: dateIN(usedOn.date) })}` : offer.to ? ` · ${t('valid till {date}', { date: dateIN(offer.to) })}` : ''}
                </small>
              </span>
              {state === 'unused' && (
                <IonButton size="small" fill="clear" onClick={() => send(offer)}>
                  {t('Send on WhatsApp')}
                </IonButton>
              )}
            </div>
          ))}
          {mayGive && (
            <IonButton size="small" fill="outline" onClick={() => setOpen(true)}>
              {t('Give a coupon')}
            </IonButton>
          )}
        </>
      )}

      <IonModal isOpen={open} onDidDismiss={() => setOpen(false)} className="dh-modal">
        <IonHeader>
          <IonToolbar>
            <IonTitle>{t('Coupon for {name}', { name: c.name })}</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <p className="section-note">{t('One use, only on {name}’s bill. A code is made for it.', { name: c.name })}</p>
          <SelectField
            label={t('Discount')}
            value={kind}
            options={[
              { value: 'amount', label: t('₹ off the bill') },
              { value: 'percent', label: t('% off the bill') },
            ]}
            onChange={setKind}
          />
          {kind === 'amount' ? <MoneyField label={t('Amount off')} value={amount} onChange={setAmount} /> : <NumberField label={t('Percent off')} value={pct} onChange={setPct} min={1} max={100} suffix="%" />}
          <MoneyField label={t('Only on bills of at least (optional)')} value={minBill} onChange={setMinBill} />
          <NumberField label={t('Valid for (days)')} value={days} onChange={setDays} min={1} max={365} />
          {!mayMessage && <p className="section-note">{t('This customer has not agreed to offers on WhatsApp, so it won’t be sent. You can tell them the code.')}</p>}
          <div className="dh-actions">
            <IonButton fill="outline" onClick={() => setOpen(false)}>
              {t('Cancel')}
            </IonButton>
            <IonButton onClick={() => void give()}>{mayMessage ? t('Make and send') : t('Make coupon')}</IonButton>
          </div>
        </IonContent>
      </IonModal>
    </div>
  );
}
