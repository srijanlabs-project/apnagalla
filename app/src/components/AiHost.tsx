import { IonButton, IonCheckbox, IonContent, IonItem, IonLabel, IonModal, IonNote, useIonAlert, useIonRouter, useIonToast } from '@ionic/react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { aiChanged, credits, pausedText, registerAiHost, type AiAsk } from '../lib/aiCredits';
import { useBusiness } from '../lib/business';
import { rupees } from '../lib/format';
import { t } from '../lib/i18n';


/**
 * R18: the AI consent screen, the "AI paused" sheet and the "credits used up" message, opened by
 * runAi() from any AI button.
 */
export default function AiHost() {
  const { isOwner } = useBusiness();
  const [ask, setAsk] = useState<AiAsk | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [alert] = useIonAlert();
  const [toast] = useIonToast();
  const router = useIonRouter();

  useEffect(() => {
    registerAiHost((a) => {
      if (a.kind === 'credits') {
        void alert({
          header: t('AI credits used up'),
          message: t('This needs at least {need} and {left} left. Type it in by hand, or recharge on the ApnaGalla website (More → AI credits).', {
            need: a.need == null ? t('{n} credits', { n: '1–2' }) : a.need === 1 ? t('1 credit') : t('{n} credits', { n: credits(a.need) }),
            left: credits(a.balance?.total ?? 0),
          }),
          buttons: [
            { text: t('OK'), role: 'cancel', handler: () => a.resolve() },
            { text: t('AI credits'), handler: () => (a.resolve(), router.push('/tabs/more/ai')) },
          ],
          onDidDismiss: () => a.resolve(),
        });
        return;
      }
      setKeep(true);
      setAsk(a);
    });
    return () => registerAiHost(null);
  }, [alert, router]);

  const close = (ok: boolean) => {
    if (ask?.kind === 'consent') ask.resolve(ok);
    else ask?.resolve();
    setAsk(null);
  };

  async function agree(keepInput: boolean) {
    if (ask?.kind !== 'consent') return;
    setBusy(true);
    try {
      await api.aiConsent(ask.businessId, keepInput, ask.terms.version);
      aiChanged();
      close(true);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, position: 'top', color: 'danger' });
    } finally {
      setBusy(false);
    }
  }

  function onAgree() {
    if (keep) return void agree(true);
    void alert({
      header: t('Not keeping what you send?'),
      message: t('Without these records, any complaint about AI use or charges will not be considered. You can turn this back on in More → AI credits.'),
      buttons: [
        { text: t('Keep for 30 days'), handler: () => void agree(true) },
        { text: t('Continue without keeping'), handler: () => void agree(false) },
      ],
    });
  }

  async function answer(itWasUs: boolean) {
    if (ask?.kind !== 'paused') return;
    setBusy(true);
    try {
      await api.aiPauseAnswer(ask.businessId, itWasUs);
      aiChanged();
      void toast({ message: itWasUs ? t('AI is on again.') : t('AI stays paused. Check staff logins in More → Staff, or call ApnaGalla.'), duration: 3000, position: 'top', color: itWasUs ? 'success' : 'warning' });
      close(false);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, position: 'top', color: 'danger' });
    } finally {
      setBusy(false);
    }
  }

  const price = ask?.kind === 'consent' ? rupees(ask.terms.pricePerCreditPaise) : '';
  return (
    <IonModal isOpen={!!ask} onDidDismiss={() => ask && close(false)} initialBreakpoint={1} breakpoints={[0, 1]} className="auto-height">
      <IonContent className="ion-padding">
        {ask?.kind === 'consent' && (
          <div className="ai-consent">
            <h2>{t('AI features use credits')}</h2>
            <p>
              {t(
                'Bill scan, product photo, voice and WhatsApp orders use AI credits, by the actual work done (about 1–2 credits for a bill scan). 1 credit = {price} + GST. Your plan includes free credits each month; credits you buy never expire. Credits are used only when the AI succeeds. Every use, with who used it, is in More → AI credits → History. Unusual use pauses AI until the owner confirms.',
                { price },
              )}
            </p>
            <IonItem lines="none" className="ai-keep">
              <IonCheckbox slot="start" checked={keep} onIonChange={(e) => setKeep(e.detail.checked)} />
              <IonLabel className="ion-text-wrap">
                <strong>{t('Keep what I send to AI for 30 days')}</strong>
                <IonNote className="block">{t('We keep the bill photo or message sent to AI for 30 days so any question about a charge can be checked. Deleted after 30 days.')}</IonNote>
              </IonLabel>
            </IonItem>
            <IonButton expand="block" disabled={busy} onClick={onAgree}>
              {t('I agree, continue')}
            </IonButton>
            <IonButton expand="block" fill="clear" disabled={busy} onClick={() => close(false)}>
              {t('Not now')}
            </IonButton>
          </div>
        )}
        {ask?.kind === 'paused' && (
          <div className="ai-paused">
            <h2>{ask.paused?.rule === 'admin' ? t('AI is paused') : t('AI paused for unusual use')}</h2>
            <p>{pausedText(ask.paused)}</p>
            {ask.paused?.rule === 'admin' ? (
              <>
                <p>{t('Please contact ApnaGalla.')}</p>
                <IonButton expand="block" onClick={() => close(false)}>
                  {t('OK')}
                </IonButton>
              </>
            ) : isOwner ? (
              <>
                <p>{t('Was this you or your staff? Everything else in the app keeps working.')}</p>
                <IonButton expand="block" disabled={busy} onClick={() => void answer(true)}>
                  {t('Yes, it was us')}
                </IonButton>
                <IonButton expand="block" fill="outline" disabled={busy} onClick={() => void answer(false)}>
                  {t('No, keep it paused')}
                </IonButton>
                <IonButton expand="block" fill="clear" onClick={() => (close(false), router.push('/tabs/more/ai'))}>
                  {t('See AI history')}
                </IonButton>
              </>
            ) : (
              <>
                <p>{t('AI is paused. Ask the owner to confirm.')}</p>
                <IonButton expand="block" onClick={() => close(false)}>
                  {t('OK')}
                </IonButton>
              </>
            )}
          </div>
        )}
      </IonContent>
    </IonModal>
  );
}
