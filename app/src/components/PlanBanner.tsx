import { IonRouterLink } from '@ionic/react';
import { useBusiness } from '../lib/business';
import { t } from '../lib/i18n';
import { featureMessage, hasFeature } from '../lib/plan';
import { CLIENT_KIND } from '../lib/platform';
import { usePlan, usePlanUsage } from '../lib/usePlan';

/**
 * Home: where the store stands on its plan, only when it matters. Trial: from 4 days or 30 bills
 * left. Free: bills left this month. Paid: the last week, and the grace days after.
 */
export default function PlanBanner() {
  const { actor, isOwner } = useBusiness();
  const p = usePlan(actor.businessId);
  const use = usePlanUsage(actor.businessId, p);
  if (!p?.enforced || !use) return null;

  let text: string | null = null;
  let warn = false;
  const daysLeft = p.status?.until ? Math.max(0, Math.ceil((Date.parse(p.status.until) - Date.now()) / 86_400_000)) : null;
  const billsLeft = use.billsLimit != null ? Math.max(0, use.billsLimit - use.bills) : null;
  if (!isOwner) {
    if (p.staffPaused) text = t('This staff login is paused: the store’s plan has fewer staff logins. Ask the owner to upgrade.');
  } else if (CLIENT_KIND === 'web' && !hasFeature(p, 'web')) {
    text = featureMessage('web');
  } else if (p.state === 'trial') {
    if ((daysLeft != null && daysLeft <= 4) || (billsLeft != null && billsLeft <= 30)) {
      text = [t('Free trial'), daysLeft != null ? t('{n} days left', { n: daysLeft }) : '', billsLeft != null ? t('{n} bills left', { n: billsLeft }) : ''].filter(Boolean).join(' · ');
      warn = (daysLeft ?? 99) <= 2 || (billsLeft ?? 99) <= 10;
    }
  } else if (p.state === 'free') {
    text = billsLeft != null ? t('Free plan · {n} bills left this month', { n: billsLeft }) : t('Free plan');
    warn = billsLeft === 0;
  } else if (p.state === 'grace') {
    text = t('Your plan has ended. Renew to keep all features.');
    warn = true;
  } else if (p.state === 'active' && !p.status?.coveredBy && daysLeft != null && daysLeft <= 7) {
    text = t('Your plan ends in {n} days', { n: daysLeft });
    warn = daysLeft <= 2;
  }
  if (!text) return null;
  return (
    <div className={`plan-banner${warn ? ' warn' : ''}`}>
      <span>{text}</span>
      {isOwner && (
        <IonRouterLink routerLink="/tabs/more/plan">
          <strong>{p.state === 'active' || p.state === 'grace' ? t('Renew') : t('See plans')}</strong>
        </IonRouterLink>
      )}
    </div>
  );
}
