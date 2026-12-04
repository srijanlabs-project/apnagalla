import { IonButton, IonRadio, IonRadioGroup, IonItem, IonLabel, useIonToast } from '@ionic/react';
import { useState } from 'react';
import { FormSection, MoneyField, NumberField, SelectField, TextArea, ToggleRow } from '../../components/Fields';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import type { WishSettings } from '../../lib/db';
import { t } from '../../lib/i18n';
import { putRecord } from '../../lib/repo';
import { AUTO_WISHES_READY, defaultAnniversaryText, defaultBirthdayText, wishSettings } from '../../lib/wishes';

/** More → Birthday and anniversary wishes (owner). */
export default function WishesScreen() {
  const { actor, settings, isOwner } = useBusiness();
  const [toast] = useIonToast();
  const [w, setW] = useState<WishSettings>(() => wishSettings(settings));
  const patch = (p: Partial<WishSettings>) => setW((cur) => ({ ...cur, ...p }));
  const coupon = w.coupon ?? null;

  async function save() {
    await putRecord('settings', actor, { ...settings, wishes: w });
    void toast({ message: t('Saved'), duration: 1500, color: 'success' });
  }

  return (
    <PageShell title={t('Birthday and anniversary wishes')} backHref="/tabs/more">
      <p className="section-note">
        {t('Customers whose birthday or anniversary is today show on Home each morning. Only customers who agreed to messages, and never anyone under 18.')}
      </p>
      <FormSection>
        <ToggleRow label={t('Wishes on')} checked={w.on} onChange={(on) => patch({ on })} disabled={!isOwner} />
      </FormSection>
      <FormSection title={t('How they are sent')}>
        <IonRadioGroup value={w.mode} onIonChange={(e) => patch({ mode: e.detail.value as WishSettings['mode'] })}>
          <IonItem lines="none">
            <IonRadio value="tap" disabled={!isOwner}>
              <IonLabel className="ion-text-wrap">
                <b>{t('One tap')}</b>
                <p>{t('A list on Home each morning. Tap Send: WhatsApp opens with the message ready.')}</p>
              </IonLabel>
            </IonRadio>
          </IonItem>
          <IonItem lines="none">
            <IonRadio value="auto" disabled={!AUTO_WISHES_READY || !isOwner}>
              <IonLabel className="ion-text-wrap">
                <b>{t('Automatic')} · {t('coming soon')}</b>
                <p>{t('Sent by itself in the morning. Needs WhatsApp Business messages or SMS from ApnaGalla, which are coming soon. Until then, use One tap.')}</p>
              </IonLabel>
            </IonRadio>
          </IonItem>
        </IonRadioGroup>
      </FormSection>
      <FormSection title={t('Messages')} note={t('{name} becomes the customer’s first name, {store} your store’s name.')}>
        <TextArea label={t('Birthday message')} value={w.birthdayText ?? defaultBirthdayText()} onChange={(birthdayText) => patch({ birthdayText })} rows={3} disabled={!isOwner} />
        <TextArea label={t('Anniversary message')} value={w.anniversaryText ?? defaultAnniversaryText()} onChange={(anniversaryText) => patch({ anniversaryText })} rows={3} disabled={!isOwner} />
      </FormSection>
      <FormSection title={t('Gift coupon (optional)')} note={t('A personal coupon is made for each wish: one use, only on that customer’s bill.')}>
        <ToggleRow
          label={t('Send a coupon with each wish')}
          checked={!!coupon}
          onChange={(on) => patch({ coupon: on ? { kind: 'amount', value: 5000, minBill: null, days: 7 } : null })}
          disabled={!isOwner}
        />
        {coupon && (
          <>
            <SelectField
              label={t('Discount')}
              value={coupon.kind}
              options={[
                { value: 'amount', label: t('₹ off the bill') },
                { value: 'percent', label: t('% off the bill') },
              ]}
              onChange={(kind) => patch({ coupon: { ...coupon, kind, value: kind === 'percent' ? 10 : 5000 } })}
            />
            {coupon.kind === 'amount' ? (
              <MoneyField label={t('Amount off')} value={coupon.value} onChange={(v) => patch({ coupon: { ...coupon, value: v ?? 0 } })} />
            ) : (
              <NumberField label={t('Percent off')} value={coupon.value} min={1} max={100} suffix="%" onChange={(v) => patch({ coupon: { ...coupon, value: v ?? 0 } })} />
            )}
            <MoneyField label={t('Only on bills of at least (optional)')} value={coupon.minBill ?? null} onChange={(minBill) => patch({ coupon: { ...coupon, minBill } })} />
            <NumberField label={t('Valid for (days)')} value={coupon.days} min={1} max={60} onChange={(days) => patch({ coupon: { ...coupon, days: days ?? 7 } })} />
          </>
        )}
      </FormSection>
      {isOwner && (
        <IonButton expand="block" onClick={() => void save()}>
          {t('Save')}
        </IonButton>
      )}
    </PageShell>
  );
}
