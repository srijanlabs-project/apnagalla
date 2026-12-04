import { useIonRouter } from '@ionic/react';
import { FEATURE_ABOUT, credits, useAiSummary, type AiFeature } from '../lib/aiCredits';
import { useBusiness } from '../lib/business';
import { t } from '../lib/i18n';

/**
 * R18: the small line under an AI button: "AI · about 1–2 credits · 37 left". Amber when low; when
 * AI is paused it says so and opens AI credits. Shows nothing while credits are off (shadow mode).
 */
export default function AiLine({ feature }: { feature: AiFeature }) {
  const { actor } = useBusiness();
  const [ai] = useAiSummary(actor.businessId);
  const router = useIonRouter();
  if (!ai || !ai.enabled || ai.staffTest) return null;
  const open = () => router.push('/tabs/more/ai');
  if (ai.status !== 'active') {
    return (
      <button type="button" className="ai-line warn" onClick={open}>
        {ai.status === 'paused' ? (ai.paused?.rule === 'admin' ? t('AI paused by ApnaGalla') : t('AI paused · Confirm it was you')) : t('AI is off for this account')}
      </button>
    );
  }
  const left = ai.balance.total;
  const low = left <= ai.lowBalance;
  return (
    <button type="button" className={`ai-line${low ? ' warn' : ''}`} onClick={open}>
      {low ? t('Low on AI credits · {left} left', { left: credits(left) }) : t('AI · {about} · {left} left', { about: FEATURE_ABOUT[feature](), left: credits(left) })}
    </button>
  );
}
