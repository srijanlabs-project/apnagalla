import { IonButton, IonCard, IonCardContent, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonModal, IonContent, IonNote, IonSegment, IonSegmentButton, IonSpinner, useIonToast } from '@ionic/react';
import { DUKAN_FEATURES, FEATURE_LABEL, PLAN_FEATURES, PLAN_MONTHS, type BillingStatusDto, type PlanDto, type PlatformInvoiceDto } from '@invoice/shared';
import { checkmarkOutline, logoWhatsapp } from 'ionicons/icons';
import QRCode from 'qrcode';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { TextField } from '../../components/Fields';
import PageShell from '../../components/PageShell';
import AccountPlan from '../../components/AccountPlan';
import { ApiError, NetworkError, api } from '../../lib/api';
import { useBusiness } from '../../lib/business';
import { shareTable, type ExportTable } from '../../lib/exportTable';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { keepPlan, planNow } from '../../lib/plan';
import { usePlanUsage } from '../../lib/usePlan';
import { payOnline } from '../../lib/razorpay';
import { useSession } from '../../lib/session';

export const STATE_TEXT: Record<BillingStatusDto['state'], () => string> = {
  trial: () => t('Free trial'),
  active: () => t('Active'),
  grace: () => t('Ended: renew now'),
  expired: () => t('Ended'),
  free: () => t('Free plan'),
};

const periodText = (p: string) => (p === 'year' ? t('12 months') : p === 'month' ? t('1 month') : t('{n} months', { n: p }));

/** ApnaGalla's GST invoice to the shop for a plan payment. */
function invoiceTable(inv: PlatformInvoiceDto, planName: string): ExportTable {
  return {
    title: t('Tax invoice {number}', { number: inv.invoiceNo }),
    subtitle: [`${inv.seller.name}${inv.seller.gstin ? ` · GSTIN ${inv.seller.gstin}` : ''}`, inv.seller.address, t('Date: {date}', { date: dateIN(inv.date) })].filter(Boolean),
    party: { heading: t('Billed to'), lines: [inv.buyer.name, inv.buyer.place, inv.buyer.gstin ? `GSTIN ${inv.buyer.gstin}` : ''].filter(Boolean) },
    columns: [{ label: t('Description') }, { label: 'SAC', width: 'auto' }, { label: t('Amount'), kind: 'money' }],
    rows: [[inv.planId === 'credits' ? t('ApnaGalla AI credits — {n} credits', { n: inv.period }) : `ApnaGalla ${planName} — ${periodText(inv.period)}`, inv.seller.sac, inv.amount]],
    foot: [
      [`GST ${inv.gstPct}%`, '', inv.gst],
      [t('Total'), '', inv.total],
    ],
    fileBase: `ApnaGalla-invoice-${inv.invoiceNo}`,
  };
}

/** What each paid plan has, in a few lines. */
function planLines(p: PlanDto): string[] {
  const f = p.limits.features === undefined || p.limits.features === 'all' ? [...PLAN_FEATURES] : p.limits.features;
  const lines = [t('Unlimited bills, items and customers'), t('Khata, stock, purchases, cash book, reports and GSTR-1')];
  if (f.length === PLAN_FEATURES.length) lines.push(t('Everything in Dukan'));
  for (const k of f.length === PLAN_FEATURES.length ? PLAN_FEATURES.filter((x) => !DUKAN_FEATURES.includes(x)) : f) lines.push(t(FEATURE_LABEL[k]));
  if (p.limits.staff != null) lines.push(p.limits.staff === 1 ? t('1 staff login') : t('{n} staff logins', { n: p.limits.staff }));
  if ((p.limits.stores ?? 1) > 1) lines.push(t('Covers {n} of your stores', { n: p.limits.stores! }));
  return lines;
}

/** The store's ApnaGalla plan: status and use, Dukan and Dukan Pro for 6, 12 or 36 months, pay, referral code, invoices. */
export default function PlanScreen() {
  const { actor, isOwner, profile } = useBusiness();
  const { me } = useSession();
  const [toast] = useIonToast();
  const [data, setData] = useState<{ status: BillingStatusDto; plans: PlanDto[] } | null>(null);
  const [invoices, setInvoices] = useState<PlatformInvoiceDto[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [period, setPeriod] = useState<string>('12');
  const [code, setCode] = useState('');
  const [quote, setQuote] = useState<{ planId: string; total: number; note: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [upiPay, setUpiPay] = useState<{ plan: PlanDto; total: number; qr: string } | null>(null);
  const now = useMemo(() => (data ? planNow({ status: data.status, at: new Date().toISOString() }) : undefined), [data]);
  const usage = usePlanUsage(actor.businessId, now);

  const say = (e: unknown) => void toast({ message: e instanceof NetworkError ? t('This needs the internet.') : e instanceof ApiError ? e.message : t('Something went wrong'), duration: 2500, position: 'top', color: 'danger' });
  const load = useCallback(() => {
    api
      .billing(actor.businessId)
      .then((d) => {
        setData(d);
        void keepPlan(actor.businessId, d.status);
      })
      .catch((e) => setFailed(e instanceof NetworkError ? t('This needs the internet.') : t('Something went wrong')));
    if (isOwner) void api.billingInvoices(actor.businessId).then((r) => setInvoices(r.invoices)).catch(() => undefined);
  }, [actor.businessId, isOwner]);
  useEffect(load, [load]);

  if (!data) return <PageShell title={t('Plan and billing')} backHref="/tabs/more">{failed ? <p>{failed}</p> : <IonSpinner />}</PageShell>;
  const { status, plans } = data;
  const paid = plans.filter((p) => p.id !== 'free' && Object.keys(p.prices ?? {}).length > 0);
  const nameOf = (id: string) => plans.find((p) => p.id === id)?.name ?? id;
  const showUse = status.enforced && (status.state === 'trial' || status.state === 'free') && usage;

  async function check(planId: string) {
    setBusy(`q:${planId}`);
    try {
      const q = await api.billingQuote(actor.businessId, { planId, period, code: code.trim() || null });
      setQuote({ planId, total: q.total, note: q.note });
      return q;
    } catch (e) {
      say(e);
      return null;
    } finally {
      setBusy(null);
    }
  }
  async function pay(plan: PlanDto) {
    if (status.canPay) {
      setBusy(`p:${plan.id}`);
      try {
        const done = await payOnline(
          actor.businessId,
          (how) => api.billingPay(actor.businessId, { planId: plan.id, period, code: code.trim() || null, how }),
          { name: me?.user.name, contact: me?.user.phone },
          (why) => void toast({ message: why || t('The payment did not go through. Try again or pick another way to pay.'), duration: 3000, position: 'top', color: 'warning' }),
        );
        if (done === 'paid') {
          void toast({ message: t('Payment received. Your plan is updated.'), duration: 3000, position: 'top', color: 'success' });
          load();
        }
      } catch (e) {
        say(e);
      } finally {
        setBusy(null);
      }
      return;
    }
    // Until online payment is set up: UPI to ApnaGalla, then a screenshot on WhatsApp.
    const q = await check(plan.id);
    if (!q || !status.payUpi) return;
    const link = `upi://pay?${new URLSearchParams({ pa: status.payUpi, pn: 'ApnaGalla', am: (q.total / 100).toFixed(2), cu: 'INR', tn: `ApnaGalla ${plan.name} ${period}m` }).toString()}`;
    setUpiPay({ plan, total: q.total, qr: await QRCode.toDataURL(link, { margin: 1, width: 240 }) });
  }
  const whatsappText = (plan: PlanDto, total: number) =>
    t('Paid {amount} for ApnaGalla {plan} ({months} months). Shop: {shop}. Code: {code}', { amount: rupees(total), plan: plan.name, months: period, shop: profile.name, code: status.referralCode });

  return (
    <PageShell title={t('Plan and billing')} backHref="/tabs/more">
      <IonCard>
        <IonCardContent>
          <h2>{status.state === 'trial' ? t('Free trial: all of {plan}', { plan: status.planName }) : status.planName}</h2>
          <p className={status.state === 'grace' || status.state === 'expired' ? 'text-danger' : undefined}>
            {STATE_TEXT[status.state]()}
            {status.until ? ` · ${t('till {date}', { date: dateIN(status.until.slice(0, 10)) })}` : ''}
            {status.daysLeft != null ? ` · ${t('{n} days left', { n: status.daysLeft })}` : ''}
          </p>
          {status.coveredBy && <p className="section-note">{t('Covered by the Dukan Pro plan of {store}.', { store: status.coveredBy })}</p>}
          {showUse && (
            <p className="section-note">
              {usage.billsLimit != null &&
                (status.state === 'trial' ? t('Bills: {n} of {max}', { n: usage.bills, max: usage.billsLimit }) : t('Bills this month: {n} of {max}', { n: usage.bills, max: usage.billsLimit }))}
              {status.limits.items != null ? ` · ${t('Items: {n} of {max}', { n: usage.items, max: status.limits.items })}` : ''}
              {status.limits.customers != null ? ` · ${t('Customers: {n} of {max}', { n: usage.customers, max: status.limits.customers })}` : ''}
            </p>
          )}
          {status.state === 'free' && status.enforced && <p className="section-note">{t('On the Free plan: 30 bills a month, no online store or staff, and the ApnaGalla mark on bills. Your data is all here.')}</p>}
          {!status.enforced && <p className="section-note">{t('Limits are not applied yet.')}</p>}
        </IonCardContent>
      </IonCard>
      {/* Shown near the top: a seller who just paid comes here for the invoice. */}
      {isOwner && invoices.length > 0 && (
        <IonList inset id="invoices">
          <IonListHeader>
            <IonLabel>{t('Invoices from ApnaGalla')}</IonLabel>
          </IonListHeader>
          {invoices.map((inv) => (
            <IonItem key={inv.id} button detail={false} onClick={() => void shareTable(actor.businessId, invoiceTable(inv, nameOf(inv.planId)), 'pdf').catch(say)}>
              <IonLabel>
                <h3>{inv.invoiceNo}</h3>
                <p>
                  {dateIN(inv.date)} · {inv.planId === 'credits' ? t('AI credits: {n}', { n: inv.period }) : `${nameOf(inv.planId)} · ${periodText(inv.period)}`}
                </p>
              </IonLabel>
              <IonNote slot="end">{rupees(inv.total)}</IonNote>
            </IonItem>
          ))}
        </IonList>
      )}
      <AccountPlan />

      {isOwner && paid.length > 0 && (
        <>
          <IonSegment value={period} onIonChange={(e) => (setPeriod(String(e.detail.value)), setQuote(null))}>
            {PLAN_MONTHS.map((m) => (
              <IonSegmentButton key={m} value={String(m)}>
                <IonLabel>{t('{n} months', { n: m })}</IonLabel>
              </IonSegmentButton>
            ))}
          </IonSegment>
          <TextField label={t('Coupon, referral or partner code')} value={code} onChange={(v) => (setCode(v.toUpperCase()), setQuote(null))} autocapitalize="characters" />
          {paid.map((p) => {
            const price = p.prices?.[period] ?? 0;
            const current = status.state === 'active' && !status.coveredBy && status.planId === p.id;
            return (
              <IonCard key={p.id} className={current ? 'plan-current' : undefined}>
                <IonCardContent>
                  <h2>
                    {p.name}
                    {current ? ` · ${t('your plan')}` : ''}
                  </h2>
                  <p>
                    <strong>{rupees(price)}</strong> + GST · {t('{amount} a month', { amount: rupees(Math.round(price / Number(period) / 100) * 100) })}
                  </p>
                  <IonList lines="none" className="plan-lines">
                    {planLines(p).map((l) => (
                      <IonItem key={l}>
                        <IonIcon icon={checkmarkOutline} slot="start" color="success" />
                        <IonLabel className="ion-text-wrap">{l}</IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                  {quote?.planId === p.id && (
                    <p>
                      <strong>{t('To pay {amount} with GST', { amount: rupees(quote.total) })}</strong>
                      {quote.note ? ` · ${quote.note}` : ''}
                    </p>
                  )}
                  <div className="detail-actions">
                    <IonButton size="small" fill="outline" disabled={!!busy} onClick={() => void check(p.id)}>
                      {t('See price')}
                    </IonButton>
                    <IonButton size="small" disabled={!!busy || (!status.canPay && !status.payUpi)} onClick={() => void pay(p)}>
                      {busy === `p:${p.id}` ? <IonSpinner name="dots" /> : current ? t('Renew') : t('Pay')}
                    </IonButton>
                  </div>
                </IonCardContent>
              </IonCard>
            );
          })}
          {!status.canPay && !status.payUpi && (
            <p className="section-note">
              {t('Online payment is not set up yet. Please contact ApnaGalla to renew.')}
              {status.supportPhone ? ` ${status.supportPhone}` : ''}
            </p>
          )}
          <p className="section-note">{status.canPay ? t('After paying, come back here; the plan updates within a minute.') : t('After you pay, ApnaGalla switches your plan on, usually within a few hours.')}</p>
          <IonButton size="small" fill="clear" onClick={load}>
            {t('Check again')}
          </IonButton>
        </>
      )}

      <IonList inset>
        <IonListHeader>
          <IonLabel>{t('Your referral code')}</IonLabel>
        </IonListHeader>
        <IonItem lines="none">
          <IonLabel>
            <h2>{status.referralCode}</h2>
            <p>{t('Other shops get a discount with it.')}</p>
          </IonLabel>
          <IonButton
            slot="end"
            fill="clear"
            href={`https://wa.me/?text=${encodeURIComponent(t('Try ApnaGalla for billing. Use my code {code} for a discount.', { code: status.referralCode }) + ` — ${profile.name}`)}`}
            target="_blank"
          >
            <IonIcon icon={logoWhatsapp} slot="icon-only" />
          </IonButton>
        </IonItem>
      </IonList>


      <IonModal isOpen={!!upiPay} onDidDismiss={() => setUpiPay(null)} initialBreakpoint={0.85} breakpoints={[0, 0.85]}>
        <IonContent className="ion-padding">
          {upiPay && (
            <div className="pay-qr">
              <h2>{t('Pay {amount} to ApnaGalla', { amount: rupees(upiPay.total) })}</h2>
              <p>
                {upiPay.plan.name} · {t('{n} months', { n: period })} · {t('GST included')}
              </p>
              <img src={upiPay.qr} alt={t('UPI QR')} width={240} height={240} />
              <p className="section-note">{status.payUpi}</p>
              <p>{t('Scan with any UPI app, then send the payment screenshot on WhatsApp.')}</p>
              {status.supportPhone && (
                <IonButton expand="block" color="success" href={`https://wa.me/${status.supportPhone.replace(/\D/g, '')}?text=${encodeURIComponent(whatsappText(upiPay.plan, upiPay.total))}`} target="_blank">
                  <IonIcon icon={logoWhatsapp} slot="start" />
                  {t('Send payment screenshot on WhatsApp')}
                </IonButton>
              )}
              <IonButton expand="block" fill="clear" onClick={() => setUpiPay(null)}>
                {t('Close')}
              </IonButton>
            </div>
          )}
        </IonContent>
      </IonModal>
    </PageShell>
  );
}
