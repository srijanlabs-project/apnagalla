import { IonButton, IonIcon } from '@ionic/react';
import type { PlanFeature } from '@invoice/shared';
import { ribbonOutline } from 'ionicons/icons';
import type { ReactNode } from 'react';
import { useBusiness } from '../lib/business';
import { t } from '../lib/i18n';
import { featureMessage } from '../lib/plan';
import { useFeature } from '../lib/usePlan';
import PageShell from './PageShell';

/** A screen that comes with a plan feature: shown in place of it when the store's plan doesn't have it. */
export default function FeatureGate({ feature, title, backHref, children }: { feature: PlanFeature; title: string; backHref: string; children: ReactNode }) {
  const { actor, isOwner } = useBusiness();
  if (useFeature(actor.businessId, feature)) return <>{children}</>;
  return (
    <PageShell title={title} backHref={backHref}>
      <div className="day-end-gate">
        <IonIcon icon={ribbonOutline} />
        <h2>{t('Upgrade your plan')}</h2>
        <p>{featureMessage(feature)}</p>
        {isOwner && (
          <IonButton expand="block" routerLink="/tabs/more/plan">
            {t('See plans')}
          </IonButton>
        )}
      </div>
    </PageShell>
  );
}
