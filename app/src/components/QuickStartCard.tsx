import { IonButton, IonCard, IonCardContent, IonIcon, IonItem, IonLabel, IonList, useIonRouter } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { checkmarkCircle, ellipseOutline } from 'ionicons/icons';
import { useEffect, useState } from 'react';
import { useBusiness } from '../lib/business';
import { db } from '../lib/db';
import { t } from '../lib/i18n';
import { loadPrinter } from '../lib/printer';
import { KEYS, kv } from '../lib/storage';

/**
 * Home, a real (not sample) new store: four steps to the first bill. It ticks itself off from what
 * is in the store, and goes away once the first bill is made or the owner hides it.
 */
export default function QuickStartCard() {
  const { actor, settings, isOwner } = useBusiness();
  const router = useIonRouter();
  const [hidden, setHidden] = useState<boolean | null>(null);
  const [printer, setPrinter] = useState(false);

  useEffect(() => {
    void kv.get<string[]>(KEYS.quickStartHidden).then((ids) => setHidden((ids ?? []).includes(actor.businessId)));
    void loadPrinter().then((p) => setPrinter(!!p));
  }, [actor.businessId]);

  const counts = useLiveQuery(
    async () => ({
      items: await db.items.where('businessId').equals(actor.businessId).filter((i) => !i.deleted).count(),
      bills: await db.invoices.where('businessId').equals(actor.businessId).count(),
    }),
    [actor.businessId],
  );

  // Until the product list is chosen, Home shows that card instead (one setup card at a time).
  if (!isOwner || hidden !== false || !counts || settings.demo || counts.bills > 0 || settings.catalogSections === undefined) return null;
  const steps = [
    { key: 'kind', done: settings.catalogSections !== undefined, label: t('Pick your kind of shop and its ready product list'), href: '/tabs/more/product-list' },
    { key: 'items', done: counts.items > 0, label: t('Check your items and prices'), href: '/tabs/items' },
    { key: 'printer', done: printer, label: t('Connect your receipt printer (if you have one)'), href: '/tabs/more/printer' },
    { key: 'bill', done: false, label: t('Make your first bill'), href: '/tabs/sale' },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  const hide = async () => {
    const ids = (await kv.get<string[]>(KEYS.quickStartHidden)) ?? [];
    await kv.set(KEYS.quickStartHidden, [...ids, actor.businessId]);
    setHidden(true);
  };

  return (
    <IonCard className="demo-card">
      <IonCardContent>
        <h2>{t('Get billing in 2 minutes')}</h2>
        <p>{t('{done} of {total} done', { done: doneCount, total: steps.length })}</p>
        <IonList lines="none">
          {steps.map((s) => (
            <IonItem key={s.key} button detail onClick={() => router.push(s.href)}>
              <IonIcon slot="start" icon={s.done ? checkmarkCircle : ellipseOutline} color={s.done ? 'success' : 'medium'} />
              <IonLabel className="ion-text-wrap">{s.label}</IonLabel>
            </IonItem>
          ))}
        </IonList>
        <IonButton fill="clear" size="small" color="medium" onClick={() => void hide()}>
          {t('Hide this')}
        </IonButton>
      </IonCardContent>
    </IonCard>
  );
}
