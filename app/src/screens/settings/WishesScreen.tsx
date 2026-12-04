import { IonButton, IonRadio, IonRadioGroup, IonItem, IonLabel, useIonToast } from '@ionic/react';
import { useState } from 'react';
import { FormSection, MoneyField, NumberField, SelectField, TextArea, TextField, ToggleRow } from '../../components/Fields';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import type { WishSettings } from '../../lib/db';
import { t } from '../../lib/i18n';
import { putRecord } from '../../lib/repo';
import { CLIENT_KIND } from '../../lib/platform';
import { DEFAULT_WISH_TIME, WISH_TEMPLATES, defaultAnniversaryText, defaultBirthdayText, fillWish, wishSettings } from '../../lib/wishes';

/** One message (birthday or anniversary): pick a ready one, edit it, see how the customer gets it. */
function MessagePicker(p: { kind: 'birthday' | 'anniversary'; value: string; store: string; disabled: boolean; onChange: (v: string) => void }) {
  const list = WISH_TEMPLATES.filter((x) => x.kind === p.kind);
  const picked = list.find((x) => x.text === p.value.trim())?.id ?? 'own';
  return (
    <>
      <SelectField
        label={p.kind === 'birthday' ? t('Birthday message') : t('Anniversary message')}
        value={picked}
        options={[...list.map((x) => ({ value: x.id, label: t(x.label) })), ...(picked === 'own' ? [{ value: 'own', label: t('My own message') }] : [])]}
        onChange={(id) => {
          const x = list.find((y) => y.id === id);
          if (x) p.onChange(x.text);
        }}
        disabled={p.disabled}
      />
      <TextArea label={t('Message (you can change it)')} value={p.value} onChange={p.onChange} rows={3} disabled={p.disabled} />
      <p className="wish-preview">
        <small>{t('Customer Priya Sharma gets:')}</small>
        <br />
        {fillWish(p.value, 'Priya Sharma', p.store || t('Your store'))}
      </p>
    </>
  );
}

/** More → Birthday and anniversary wishes (owner). */
export default function WishesScreen() {
  const { actor, settings, isOwner, profile } = useBusiness();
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
            <IonRadio value="auto" disabled={!isOwner}>
              <IonLabel className="ion-text-wrap">
                <b>{t('Automatic')}</b>
                <p>{t('Every morning your phone gets a notification with the day’s birthdays and anniversaries. Tap it, then Send for each: WhatsApp opens with the message ready.')}</p>
                <p>{t('Coming soon: WhatsApp Business messages and SMS from ApnaGalla will send them by themselves, with nobody tapping.')}</p>
              </IonLabel>
            </IonRadio>
          </IonItem>
        </IonRadioGroup>
        {w.mode === 'auto' && (
          <>
            <TextField label={t('Notification at')} type="time" value={w.time || DEFAULT_WISH_TIME} onChange={(time) => patch({ time: time || DEFAULT_WISH_TIME })} disabled={!isOwner} />
            <p className="section-note">
              {CLIENT_KIND === 'web'
                ? t('Notifications ring on the ApnaGalla Android app of the owner. On the website, the Wishes card on Home shows the day’s list.')
                : t('Only on this app of the owner. Allow notifications for ApnaGalla if the phone asks.')}
            </p>
          </>
        )}
      </FormSection>
      <FormSection
        title={t('Messages')}
        note={t('Pick a ready message for all customers, or write your own. {name} becomes each customer’s first name, {store} your store’s name.')}
      >
        <MessagePicker kind="birthday" value={w.birthdayText ?? defaultBirthdayText()} store={profile.name} disabled={!isOwner} onChange={(birthdayText) => patch({ birthdayText })} />
        <MessagePicker kind="anniversary" value={w.anniversaryText ?? defaultAnniversaryText()} store={profile.name} disabled={!isOwner} onChange={(anniversaryText) => patch({ anniversaryText })} />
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
