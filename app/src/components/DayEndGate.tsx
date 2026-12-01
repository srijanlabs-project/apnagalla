import { IonButton, IonIcon, IonSpinner } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { lockClosedOutline, ribbonOutline, syncOutline } from 'ionicons/icons';
import { useState, type ReactNode } from 'react';
import { useBusiness } from '../lib/business';
import { billingBlocked, openingBlocked } from '../lib/dayEnd';
import { billProblem } from '../lib/plan';
import { usePlan } from '../lib/usePlan';
import { todayISO } from '@invoice/shared';
import { dateIN } from '../lib/format';
import { t } from '../lib/i18n';
import { syncAgain } from '../lib/syncEngine';
import PageShell from './PageShell';

/**
 * Billing waits until the last business day is closed (day-end cash count), then until today's
 * day-start cash count is done. Shown in place of the counter and new-bill screens. The warehouse and accountant logins never bill, so never see it.
 * With `plan`: also when the store's plan allows no more bills now (trial or Free plan used up).
 */
export default function DayEndGate({ children, backHref = '/tabs/home', plan = false }: { children: ReactNode; backHref?: string; plan?: boolean }) {
  const { actor, settings, isOwner } = useBusiness();
  const [syncing, setSyncing] = useState(false);
  const kept = usePlan(actor.businessId);
  const planBlock = useLiveQuery(async () => (plan ? await billProblem(actor) : null), [actor, plan, kept]);
  const blocked = useLiveQuery(
    async () => (await billingBlocked(actor.businessId, settings)) ?? ((await openingBlocked(actor.businessId, settings)) ? ('open' as const) : false),
    [actor.businessId, settings],
  );
  if (blocked === undefined || planBlock === undefined) return null;
  if (planBlock)
    return (
      <PageShell title={t('Upgrade your plan')} backHref={backHref}>
        <div className="day-end-gate">
          <IonIcon icon={ribbonOutline} />
          <h2>{t('Billing is paused')}</h2>
          <p>{planBlock.message}</p>
          {isOwner && (
            <IonButton expand="block" routerLink="/tabs/more/plan">
              {t('See plans')}
            </IonButton>
          )}
        </div>
      </PageShell>
    );
  if (!blocked) return <>{children}</>;
  const opening = blocked === 'open';
  const pending = opening ? todayISO() : blocked.date;
  return (
    <PageShell title={opening ? t('Open the store first') : t('Close the day first')} backHref={backHref}>
      <div className="day-end-gate">
        <IonIcon icon={lockClosedOutline} />
        {opening ? (
          <>
            <h2>{t('The store is not opened today')}</h2>
            <p>{t('Count the cash in the counter before the first sale. It takes a minute.')}</p>
          </>
        ) : (
          <>
            <h2>{blocked.count > 1 ? t('{n} days are not closed yet', { n: blocked.count }) : t('{date} is not closed yet', { date: dateIN(pending) })}</h2>
            <p>{t('Count the cash and close that day before starting a new one. It takes a minute.')}</p>
          </>
        )}
        <IonButton expand="block" routerLink={`/tabs/cash-book?date=${pending}`}>
          {opening ? t('Open the store') : t('Close {date}', { date: dateIN(pending) })}
        </IonButton>
        <IonButton
          expand="block"
          fill="clear"
          disabled={syncing}
          onClick={() => {
            setSyncing(true);
            void syncAgain().finally(() => setSyncing(false));
          }}
        >
          {syncing ? <IonSpinner name="dots" /> : <IonIcon icon={syncOutline} slot="start" />} {opening ? t('Opened on another phone? Sync now') : t('Closed on another phone? Sync now')}
        </IonButton>
      </div>
    </PageShell>
  );
}
