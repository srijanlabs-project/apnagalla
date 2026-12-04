import { IonButton, IonCard, IonCardContent, IonContent, IonIcon, IonInput, IonItem, IonLabel, IonList, IonListHeader, IonModal, IonNote, IonSegment, IonSegmentButton, IonToggle, useIonAlert, useIonToast } from '@ionic/react';
import { logoWhatsapp } from 'ionicons/icons';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import PageShell from '../../components/PageShell';
import { api } from '../../lib/api';
import { FEATURE_LABEL, aiChanged, credits, pausedText, useAiSummary, type AiCallDetail, type AiHistory, type AiMove } from '../../lib/aiCredits';
import { useBusiness } from '../../lib/business';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { CLIENT_KIND } from '../../lib/platform';
import { payOnline } from '../../lib/razorpay';
import { useSession } from '../../lib/session';

const MOVE_TEXT: Record<AiMove['kind'], (m: AiMove) => string> = {
  grant: () => t('Free credits for the month'),
  expire: () => t('Last month’s free credits ended'),
  welcome: () => t('Welcome credits'),
  purchase: () => t('Recharge'),
  add: (m) => (m.addType === 'paid_offline' ? t('Recharge (paid to ApnaGalla)') : t('Added by ApnaGalla')),
  resume: () => t('AI turned on again'),
};
const when = (iso: string) => `${dateIN(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
const monthEnd = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
};

/**
 * R18 More → AI credits: the account's balance (shared by all the owner's stores), recharge (on the
 * web only: the Android app shows no prices or buy button), every AI use, and settings.
 */
export default function AiCreditsScreen() {
  const { actor, isOwner } = useBusiness();
  const { me } = useSession();
  const [ai, reload] = useAiSummary(actor.businessId);
  const [hist, setHist] = useState<AiHistory | null>(null);
  const [tab, setTab] = useState<'history' | 'settings'>('history');
  const [busy, setBusy] = useState(false);
  const [other, setOther] = useState('');
  const [upi, setUpi] = useState<{ n: number; total: number; qr: string; upi: string; support: string | null } | null>(null);
  const [detail, setDetail] = useState<AiCallDetail | null>(null);
  const [toast] = useIonToast();
  const [alert] = useIonAlert();
  const say = (e: unknown) => void toast({ message: (e as Error).message, duration: 3000, position: 'top', color: 'danger' });

  const loadHistory = useCallback(
    async (more = false) => {
      try {
        const before = more && hist ? [...hist.calls, ...hist.moves].map((x) => x.at).sort()[0] : undefined;
        const h = await api.aiHistory(actor.businessId, before);
        setHist((cur) => (more && cur ? { calls: [...cur.calls, ...h.calls], moves: [...cur.moves, ...h.moves] } : h));
      } catch (e) {
        say(e);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [actor.businessId, hist],
  );
  useEffect(() => {
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor.businessId]);

  async function recharge(n: number) {
    if (!ai || n < ai.minPack) return void toast({ message: t('Buy at least {n} credits', { n: ai?.minPack ?? 25 }), duration: 2500, position: 'top', color: 'warning' });
    setBusy(true);
    try {
      const [{ status }, q] = await Promise.all([api.billing(actor.businessId), api.aiRechargeQuote(actor.businessId, n)]);
      if (status.canPay) {
        const done = await payOnline(
          actor.businessId,
          (how) => api.aiRecharge(actor.businessId, n, how),
          { name: me?.user.name, contact: me?.user.phone },
          (why) => void toast({ message: why || t('The payment did not go through. Try again or pick another way to pay.'), duration: 3000, position: 'top', color: 'warning' }),
        );
        if (done === 'paid') {
          void toast({ message: t('Payment received. {n} credits added.', { n }), duration: 3000, position: 'top', color: 'success' });
          reload();
          void loadHistory();
        }
      } else if (status.payUpi) {
        const link = `upi://pay?${new URLSearchParams({ pa: status.payUpi, pn: 'ApnaGalla', am: (q.total / 100).toFixed(2), cu: 'INR', tn: `ApnaGalla AI credits ${n}` }).toString()}`;
        setUpi({ n, total: q.total, qr: await QRCode.toDataURL(link, { margin: 1, width: 240 }), upi: status.payUpi, support: status.supportPhone ?? null });
      } else {
        say(new Error(t('Online payment is not set up yet. Please contact ApnaGalla.')));
      }
    } catch (e) {
      say(e);
    } finally {
      setBusy(false);
    }
  }

  async function keepInput(on: boolean) {
    if (!ai?.consent || on === ai.consent.keepInput) return;
    const save = async () => {
      try {
        await api.aiKeepInput(actor.businessId, on);
        reload();
      } catch (e) {
        say(e);
      }
    };
    if (on) return void save();
    void alert({
      header: t('Not keeping what you send?'),
      message: t('Without these records, any complaint about AI use or charges will not be considered. You can turn this back on in More → AI credits.'),
      buttons: [
        { text: t('Keep for 30 days'), role: 'cancel', handler: () => reload() },
        { text: t('Stop keeping'), handler: () => void save() },
      ],
    });
  }

  async function staffRule(userId: string, rule: { off: boolean; dailyCredits: number | null }) {
    try {
      await api.aiStaffRule(actor.businessId, userId, rule);
      reload();
    } catch (e) {
      say(e);
    }
  }

  async function answer(itWasUs: boolean) {
    setBusy(true);
    try {
      await api.aiPauseAnswer(actor.businessId, itWasUs);
      aiChanged();
    } catch (e) {
      say(e);
    } finally {
      setBusy(false);
    }
  }

  async function open(callId: string) {
    try {
      setDetail(await api.aiCall(actor.businessId, callId));
    } catch (e) {
      say(e);
    }
  }

  if (!ai)
    return (
      <PageShell title={t('AI credits')} backHref="/tabs/more">
        <p className="section-note ion-padding">{t('AI credits need the internet.')}</p>
      </PageShell>
    );
  const b = ai.balance;
  const rows = hist
    ? [...hist.calls.map((c) => ({ at: c.at, call: c, move: null as AiMove | null })), ...hist.moves.map((m) => ({ at: m.at, call: null, move: m }))].sort((x, y) => (x.at < y.at ? 1 : -1))
    : [];
  return (
    <PageShell title={t('AI credits')} backHref="/tabs/more">
      {ai.status !== 'active' && (
        <IonCard color="warning">
          <IonCardContent>
            <h2>{ai.status === 'paused' ? t('AI paused for unusual use') : t('AI is off for this account')}</h2>
            <p>{pausedText(ai.paused)}</p>
            {ai.status === 'paused' && ai.paused?.rule !== 'admin' && isOwner ? (
              <>
                <IonButton disabled={busy} onClick={() => void answer(true)}>
                  {t('Yes, it was us')}
                </IonButton>
                <IonButton fill="outline" disabled={busy} onClick={() => void answer(false)}>
                  {t('No, keep it paused')}
                </IonButton>
              </>
            ) : (
              <p>{isOwner ? t('Please contact ApnaGalla.') : t('AI is paused. Ask the owner to confirm.')}</p>
            )}
          </IonCardContent>
        </IonCard>
      )}

      <IonCard>
        <IonCardContent>
          <h2 className="ai-total">{t('{n} credits', { n: credits(b.total) })}</h2>
          {!ai.enabled && <p className="section-note">{t('AI credits start soon. Until then AI is free; uses are shown here.')}</p>}
          <p>
            {ai.monthlyCredits > 0 && `${t('This month’s free: {n} of {max} (ends {date})', { n: credits(b.free), max: credits(ai.monthlyCredits), date: dateIN(monthEnd(b.freeMonth)) })} · `}
            {b.bonus > 0 && `${t('Given: {n}', { n: credits(b.bonus) })} · `}
            {t('Bought: {n}', { n: credits(b.paid) })}
          </p>
          <p className="section-note">
            {t('Used this month: {n} credits in {calls} uses', { n: credits(ai.usedThisMonth.credits), calls: ai.usedThisMonth.calls })}
            {' · '}
            {t('Shared by all your stores')}
          </p>
        </IonCardContent>
      </IonCard>

      {isOwner && CLIENT_KIND === 'web' && (
        <IonList inset>
          <IonListHeader>
            <IonLabel>{t('Recharge')}</IonLabel>
          </IonListHeader>
          {ai.packs.map((n) => (
            <IonItem key={n} button detail={false} disabled={busy} onClick={() => void recharge(n)}>
              <IonLabel>{t('{n} credits', { n })}</IonLabel>
              <IonNote slot="end">
                {rupees(n * ai.terms.pricePerCreditPaise)} + GST = {rupees(Math.round(n * ai.terms.pricePerCreditPaise * 1.18))}
              </IonNote>
            </IonItem>
          ))}
          <IonItem>
            <IonInput type="number" inputmode="numeric" label={t('Other amount')} labelPlacement="stacked" placeholder={t('At least {n}', { n: ai.minPack })} value={other} onIonInput={(e) => setOther(String(e.detail.value ?? ''))} />
            <IonButton slot="end" disabled={busy || !other} onClick={() => void recharge(Math.floor(Number(other)))}>
              {t('Buy')}
            </IonButton>
          </IonItem>
          <IonItem lines="none">
            <IonNote className="ion-text-wrap">{t('Bought credits never expire. Each recharge gets a GST invoice in More → Plan.')}</IonNote>
            <IonButton slot="end" size="small" fill="outline" routerLink="/tabs/more/plan">
              {t('See invoices')}
            </IonButton>
          </IonItem>
        </IonList>
      )}
      {isOwner && CLIENT_KIND !== 'web' && <p className="section-note ion-padding-horizontal">{t('To add credits, open ApnaGalla on the web and go to More → AI credits.')}</p>}

      <IonSegment value={tab} onIonChange={(e) => setTab(e.detail.value as 'history' | 'settings')}>
        <IonSegmentButton value="history">{t('History')}</IonSegmentButton>
        <IonSegmentButton value="settings">{t('Settings')}</IonSegmentButton>
      </IonSegment>

      {tab === 'history' && (
        <IonList>
          {!rows.length && (
            <IonItem lines="none">
              <IonNote>{t('No AI use yet.')}</IonNote>
            </IonItem>
          )}
          {rows.map((r) =>
            r.call ? (
              <IonItem key={r.call.id} button detail={false} onClick={() => void open(r.call!.id)}>
                <IonLabel className="ion-text-wrap">
                  <h3>{FEATURE_LABEL[r.call.feature]?.() ?? r.call.feature}</h3>
                  <p>
                    {when(r.call.at)} · {r.call.name ?? t('(no name)')}
                    {r.call.store ? ` · ${r.call.store}` : ''}
                    {r.call.result === 'failed' || r.call.result === 'refused' ? ` · ${t('not read, no charge')}` : ''}
                  </p>
                </IonLabel>
                <IonNote slot="end">{r.call.result === 'charged' ? `−${credits(r.call.credits)}` : r.call.result === 'free' ? t('free') : '0'}</IonNote>
              </IonItem>
            ) : (
              <IonItem key={r.move!.id}>
                <IonLabel className="ion-text-wrap">
                  <h3>{MOVE_TEXT[r.move!.kind]?.(r.move!) ?? r.move!.kind}</h3>
                  <p>{when(r.move!.at)}</p>
                </IonLabel>
                <IonNote slot="end">{r.move!.credits > 0 ? `+${credits(r.move!.credits)}` : r.move!.credits < 0 ? `−${credits(-r.move!.credits)}` : ''}</IonNote>
              </IonItem>
            ),
          )}
          {hist && hist.calls.length + hist.moves.length >= 50 && (
            <IonButton expand="block" fill="clear" onClick={() => void loadHistory(true)}>
              {t('Show older')}
            </IonButton>
          )}
        </IonList>
      )}

      {tab === 'settings' && (
        <IonList>
          <IonItem>
            <IonToggle checked={!!ai.consent?.keepInput} disabled={!ai.consent} onIonChange={(e) => void keepInput(e.detail.checked)}>
              <IonLabel className="ion-text-wrap">
                {t('Keep what I send to AI for 30 days')}
                <IonNote className="block">{ai.consent ? t('So any question about a charge can be checked.') : t('You will be asked when you next use AI.')}</IonNote>
              </IonLabel>
            </IonToggle>
          </IonItem>
          {isOwner && ai.staff.length > 0 && (
            <>
              <IonListHeader>
                <IonLabel>{t('Staff AI limits')}</IonLabel>
              </IonListHeader>
              {ai.staff.map((s) => (
                <IonItem key={s.userId}>
                  <IonLabel className="ion-text-wrap">
                    <h3>{s.name ?? s.phone}</h3>
                    <IonInput
                      type="number"
                      inputmode="numeric"
                      label={t('Daily limit (credits)')}
                      labelPlacement="stacked"
                      placeholder={t('No limit')}
                      disabled={s.off}
                      value={s.dailyCredits ?? ''}
                      onIonChange={(e) => {
                        const n = Math.floor(Number(e.detail.value));
                        void staffRule(s.userId, { off: s.off, dailyCredits: n > 0 ? n : null });
                      }}
                    />
                  </IonLabel>
                  <IonToggle slot="end" checked={!s.off} onIonChange={(e) => void staffRule(s.userId, { off: !e.detail.checked, dailyCredits: s.dailyCredits })}>
                    {t('AI on')}
                  </IonToggle>
                </IonItem>
              ))}
            </>
          )}
        </IonList>
      )}

      <IonModal isOpen={!!upi} onDidDismiss={() => setUpi(null)} initialBreakpoint={0.85} breakpoints={[0, 0.85]}>
        <IonContent className="ion-padding">
          {upi && (
            <div className="pay-qr">
              <h2>{t('Pay {amount} to ApnaGalla', { amount: rupees(upi.total) })}</h2>
              <p>
                {t('{n} credits', { n: upi.n })} · {t('GST included')}
              </p>
              <img src={upi.qr} alt={t('UPI QR')} width={240} height={240} />
              <p className="section-note">{upi.upi}</p>
              <p>{t('Scan with any UPI app, then send the payment screenshot on WhatsApp. Credits are added once ApnaGalla checks the payment.')}</p>
              {upi.support && (
                <IonButton expand="block" color="success" href={`https://wa.me/${upi.support.replace(/\D/g, '')}?text=${encodeURIComponent(t('Paid {amount} for {n} ApnaGalla AI credits.', { amount: rupees(upi.total), n: upi.n }))}`} target="_blank">
                  <IonIcon icon={logoWhatsapp} slot="start" />
                  {t('Send payment screenshot on WhatsApp')}
                </IonButton>
              )}
              <IonButton expand="block" fill="clear" onClick={() => setUpi(null)}>
                {t('Close')}
              </IonButton>
            </div>
          )}
        </IonContent>
      </IonModal>

      <IonModal isOpen={!!detail} onDidDismiss={() => setDetail(null)} initialBreakpoint={0.9} breakpoints={[0, 0.9]}>
        <IonContent className="ion-padding">
          {detail && (
            <div className="ai-call">
              <h2>{FEATURE_LABEL[detail.feature]?.() ?? detail.feature}</h2>
              <p>
                {when(detail.at)} · {detail.name ?? ''} · {detail.device ?? ''}
              </p>
              <p>
                {detail.result === 'charged' ? t('{n} credits used', { n: credits(detail.credits) }) : detail.result === 'free' ? t('Free') : t('Not read, no charge')}
              </p>
              {detail.requestId && <p className="section-note">{t('Reference: {id}', { id: detail.requestId })}</p>}
              {detail.input?.base64 && <img className="ai-input" src={`data:${detail.input.mediaType ?? 'image/jpeg'};base64,${detail.input.base64}`} alt={t('What was sent')} />}
              {detail.input?.text && <pre className="ai-input-text">{detail.input.text}</pre>}
              {!detail.input && detail.inputKept && <p className="section-note">{t('The photo or text was kept for 30 days and has now been deleted.')}</p>}
              <IonButton expand="block" fill="clear" onClick={() => setDetail(null)}>
                {t('Close')}
              </IonButton>
            </div>
          )}
        </IonContent>
      </IonModal>
    </PageShell>
  );
}
