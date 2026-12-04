import { IonCard, IonCardContent, IonItem, IonLabel, IonList, IonListHeader, IonNote, useIonRouter } from '@ionic/react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { credits, useAiSummary } from '../lib/aiCredits';
import { useBusiness } from '../lib/business';
import { dateIN } from '../lib/format';
import { t } from '../lib/i18n';

type Account = NonNullable<Awaited<ReturnType<typeof api.billingAccount>>>;

/**
 * R18 More → Plan for the owner's whole account: each package (a Dukan Pro covers 3 stores and
 * adds 50 AI credits a month), stores used of stores covered, AI credits, and what to do for a
 * store no package covers.
 */
export default function AccountPlan() {
  const { actor, isOwner } = useBusiness();
  const [acc, setAcc] = useState<Account | null>(null);
  const [ai] = useAiSummary(actor.businessId);
  const router = useIonRouter();
  useEffect(() => {
    if (isOwner) void api.billingAccount(actor.businessId).then(setAcc).catch(() => setAcc(null));
  }, [actor.businessId, isOwner]);
  if (!isOwner || !acc) return null;
  const here = acc.stores.find((s) => s.businessId === actor.businessId);
  const thisUncovered = !!here && !here.covered && acc.packages.length > 0;
  const multi = acc.stores.length > 1 || acc.packages.length > 1;
  return (
    <>
      {thisUncovered && (
        <IonCard color="warning">
          <IonCardContent>
            <h2>{t('This store is not covered yet')}</h2>
            <p>
              {t('Your packages cover {covered} stores and you have {used} on them. To add {store}: buy another Dukan Pro here (covers 3 more stores, +50 AI credits a month), or upgrade.', {
                covered: acc.storesCovered,
                used: acc.storesUsed,
                store: here!.name,
              })}
            </p>
          </IonCardContent>
        </IonCard>
      )}
      {multi && (
        <IonList inset>
          <IonListHeader>
            <IonLabel>{t('Your account')}</IonLabel>
          </IonListHeader>
          <IonItem lines="full">
            <IonLabel className="ion-text-wrap">
              {t('{n} packages · {used} of {covered} stores covered', { n: acc.packages.length, used: acc.storesUsed, covered: acc.storesCovered })}
            </IonLabel>
          </IonItem>
          {acc.packages.map((p) => (
            <IonItem key={p.businessId} lines="full">
              <IonLabel className="ion-text-wrap">
                <h3>{p.planName}</h3>
                <p>{t('Paid on {store} · covers {n} stores', { store: p.store, n: p.covers })}</p>
              </IonLabel>
              <IonNote slot="end">{t('till {date}', { date: dateIN(p.until.slice(0, 10)) })}</IonNote>
            </IonItem>
          ))}
          {acc.stores.map((s) => (
            <IonItem key={s.businessId} lines="full">
              <IonLabel className="ion-text-wrap">
                <h3>{s.name}</h3>
                <p>{s.covered ? (s.coveredBy ? t('Covered by the plan of {store}', { store: s.coveredBy }) : s.planName) : t('Not covered: Free plan')}</p>
              </IonLabel>
            </IonItem>
          ))}
        </IonList>
      )}
      {ai && (
        <IonList inset>
          <IonItem button detail onClick={() => router.push('/tabs/more/ai')} lines="none">
            <IonLabel>{t('AI credits')}</IonLabel>
            <IonNote slot="end">{t('{n} left', { n: credits(ai.balance.total) })}</IonNote>
          </IonItem>
        </IonList>
      )}
    </>
  );
}
