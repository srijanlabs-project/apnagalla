import { IonBadge, useIonAlert, useIonRouter } from '@ionic/react';
import type { PlanFeature } from '@invoice/shared';
import { useEffect } from 'react';
import { useBusiness } from '../lib/business';
import { t } from '../lib/i18n';
import { featurePlanName } from '../lib/plan';

/**
 * When a save is stopped by the store's plan (a feature it doesn't have, the trial's or Free plan's
 * bills, items or customers), this asks to upgrade. The owner goes to More → Plan; staff are told
 * to ask the owner.
 */
export default function PlanLimitSheet() {
  const { isOwner } = useBusiness();
  const [alert] = useIonAlert();
  const router = useIonRouter();
  useEffect(() => {
    let last = 0;
    const show = (e: Event) => {
      // One save can stop more than once (a screen retrying); show it once.
      if (Date.now() - last < 1500) return;
      last = Date.now();
      const { message } = (e as CustomEvent<{ message: string; feature?: PlanFeature }>).detail;
      void alert({
        header: t('Upgrade your plan'),
        message,
        buttons: isOwner
          ? [
              { text: t('Later'), role: 'cancel' },
              { text: t('See plans'), handler: () => router.push('/tabs/more/plan') },
            ]
          : [{ text: t('OK'), role: 'cancel' }],
      });
    };
    window.addEventListener('plan-limit', show);
    return () => window.removeEventListener('plan-limit', show);
  }, [alert, router, isOwner]);
  return null;
}

/** A small "Pro" (or "Dukan") tag beside a feature the plan doesn't have. */
export function PlanTag({ feature }: { feature: PlanFeature }) {
  return (
    <IonBadge color="warning" className="plan-tag">
      {featurePlanName(feature)}
    </IonBadge>
  );
}
