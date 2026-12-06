import { IonButton, IonCard, IonCardContent, IonIcon, IonItem, IonLabel, IonList, IonSpinner, useIonActionSheet, useIonAlert, useIonRouter, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { checkmarkCircle, ellipseOutline } from 'ionicons/icons';
import { useState } from 'react';
import { useBusiness } from '../lib/business';
import { SECTION_LABEL } from '../lib/catalog';
import { db } from '../lib/db';
import { DEMO_SECTIONS, demoStepDone, removeDemo, seedDemo } from '../lib/demo';
import { t } from '../lib/i18n';

/** The tour: what to try in the sample shop, in order. */
const STEPS = [
  { key: 'sale', label: () => t('Make a bill with New sale'), href: '/tabs/sale' },
  { key: 'share', label: () => t('Open a bill: print it or share it on WhatsApp (the UPI QR is on it)'), href: '/tabs/invoices' },
  { key: 'store', label: () => t('See your online store and share its link'), href: '/tabs/more/online-store' },
  { key: 'stock', label: () => t('Check items, stock and low stock'), href: '/tabs/items' },
  { key: 'khata', label: () => t('See who owes you (khata) and send a reminder'), href: '/tabs/customers' },
  { key: 'reports', label: () => t('See today’s sales and profit in Reports'), href: '/tabs/reports' },
  { key: 'close', label: () => t('Counter Close: count the cash'), href: '/tabs/cash-book' },
] as const;

/**
 * Home, owner of a new store: "Try with a sample shop" fills the store with a working shop of the
 * chosen kind; then a short tour, and "Remove sample data" before real use.
 */
export default function DemoCard() {
  const { actor, settings, isOwner } = useBusiness();
  const router = useIonRouter();
  const [sheet] = useIonActionSheet();
  const [alert] = useIonAlert();
  const [toast] = useIonToast();
  const [busy, setBusy] = useState(false);
  const isNew = useLiveQuery(
    async () => !(await db.items.where('businessId').equals(actor.businessId).filter((i) => !i.deleted).count()) && !(await db.invoices.where('businessId').equals(actor.businessId).count()),
    [actor.businessId],
  );
  const demo = settings.demo;
  if (!isOwner || (!demo && !isNew)) return null;
  const fail = (e: unknown) => void toast({ message: (e as Error).message, duration: 3500, color: 'danger' });

  const start = () =>
    void sheet({
      header: t('What kind of shop?'),
      buttons: [
        ...DEMO_SECTIONS.map((s) => ({
          text: SECTION_LABEL[s](),
          handler: () => {
            setBusy(true);
            void seedDemo(actor, s)
              .then(() => toast({ message: t('Sample shop ready. Follow the steps on Home.'), duration: 2500, color: 'success' }))
              .catch(fail)
              .finally(() => setBusy(false));
          },
        })),
        { text: t('Cancel'), role: 'cancel' },
      ],
    });

  const remove = () =>
    void alert({
      header: t('Remove sample data?'),
      message: t('The sample items, customers, supplier, stock and online store are removed and the sample bills are cancelled. Your own entries stay.'),
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Remove'),
          role: 'destructive',
          handler: () => {
            setBusy(true);
            void removeDemo(actor)
              .then(() => toast({ message: t('Sample data removed'), duration: 2000, color: 'success' }))
              .catch(fail)
              .finally(() => setBusy(false));
          },
        },
      ],
    });

  if (busy)
    return (
      <div className="setup-banner">
        <span>
          <strong>{demo ? t('Removing sample data…') : t('Setting up the sample shop…')}</strong>
          <small>{t('This takes a few seconds.')}</small>
        </span>
        <IonSpinner name="dots" />
      </div>
    );

  if (!demo)
    return (
      <button type="button" className="setup-banner" onClick={start}>
        <span>
          <strong>{t('New here? Try with a sample shop')}</strong>
          <small>{t('Items with prices, logo, UPI QR, online store, bills and stock, ready in one tap. Remove it any time.')}</small>
        </span>
        <span className="setup-banner-go">{t('Try')}</span>
      </button>
    );

  const done = new Set(demo.done ?? []);
  return (
    <IonCard className="demo-card">
      <IonCardContent>
        <h2>{t('Sample shop: try these')}</h2>
        <p>{t('{done} of {total} done', { done: STEPS.filter((s) => done.has(s.key)).length, total: STEPS.length })}</p>
        <IonList lines="none">
          {STEPS.map((s) => (
            <IonItem
              key={s.key}
              button
              detail
              onClick={() => {
                void demoStepDone(actor, s.key);
                router.push(s.href);
              }}
            >
              <IonIcon slot="start" icon={done.has(s.key) ? checkmarkCircle : ellipseOutline} color={done.has(s.key) ? 'success' : 'medium'} />
              <IonLabel className="ion-text-wrap">{s.label()}</IonLabel>
            </IonItem>
          ))}
        </IonList>
        <IonButton fill="outline" color="danger" size="small" onClick={remove}>
          {t('Remove sample data')}
        </IonButton>
        <p className="section-note">{t('Remove it before you start real billing. Sample bills stay as cancelled.')}</p>
      </IonCardContent>
    </IonCard>
  );
}
