import { IonBadge, IonButton, IonButtons, IonCard, IonCardContent, IonContent, IonHeader, IonItem, IonLabel, IonList, IonListHeader, IonModal, IonNote, IonSearchbar, IonSpinner, IonTitle, IonToggle, IonToolbar, useIonAlert, useIonToast } from '@ionic/react';
import { useCallback, useEffect, useState } from 'react';
import { SelectField, TextField } from '../../components/Fields';
import { errorMessage } from '../../lib/api';
import { credits } from '../../lib/aiCredits';
import { ADD_TYPE_LABEL, adminApi, phoneText, rs, type AddType, type AdminMe, type SellerDetail, type SellerRow, type SellerTotals } from './adminApi';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const STATUS: Record<string, { text: string; color: string }> = {
  active: { text: 'AI on', color: 'success' },
  paused: { text: 'AI paused', color: 'warning' },
  off: { text: 'AI off', color: 'danger' },
};

export function TotalsCard({ t: x }: { t: SellerTotals }) {
  return (
    <IonCard>
      <IonCardContent>
        <h2>
          AI this month {x.enabled ? '' : <IonBadge color="medium">credits off (shadow)</IonBadge>}
        </h2>
        <p>
          Cost today {rs(x.aiCostTodayRs)} · month {rs(x.aiCostMonthRs)} · {x.aiCallsMonth} calls · {credits(x.creditsUsedMonth)} credits used ({rs(x.creditValueUsedRs)})
        </p>
        <p>
          Margin {rs(x.marginMonthRs)} · Credit sales {rs(x.creditSalesMonthRs)} ({x.creditSalesCount}) · Advance held {rs(x.advanceHeldRs)} · Paused now {x.pausedNow}
        </p>
        {x.top.length > 0 && <p className="section-note">Top: {x.top.map((u) => `${u.name ?? phoneText(u.phone)} ${rs(u.costRs)}`).join(' · ')}</p>}
      </IonCardContent>
    </IonCard>
  );
}

/** Viewer: the totals only. */
export function AdminTotals({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [x, setX] = useState<SellerTotals | null>(null);
  useEffect(() => {
    if (isOpen) void adminApi.totals().then(setX).catch(() => setX(null));
  }, [isOpen]);
  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonContent className="ion-padding">
        {x ? <TotalsCard t={x} /> : <IonSpinner />}
        <IonButton expand="block" onClick={onClose}>
          Close
        </IonButton>
      </IonContent>
    </IonModal>
  );
}

/** R18 Admin → Sellers: every store's app and AI use, cost, revenue and margin; open one for details. */
export default function AdminSellers({ isOpen, onClose, me }: { isOpen: boolean; onClose: () => void; me: AdminMe }) {
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ sellers: SellerRow[]; totals: SellerTotals } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [toast] = useIonToast();
  const fail = useCallback((e: unknown) => void toast({ message: errorMessage(e), duration: 3000, color: 'danger' }), [toast]);
  const load = useCallback(() => void adminApi.sellers(q.trim() || undefined).then(setData).catch(fail), [q, fail]);
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [isOpen, load]);

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose} className="wide-modal">
      <IonHeader>
        <IonToolbar>
          <IonTitle>Sellers and AI use</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>Close</IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonSearchbar value={q} onIonInput={(e) => setQ(String(e.detail.value ?? ''))} placeholder="Search store, phone or city" />
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {!data ? (
          <div className="center-fill">
            <IonSpinner />
          </div>
        ) : (
          <>
            <TotalsCard t={data.totals} />
            <IonList>
              {data.sellers.map((s) => (
                <IonItem key={s.businessId} button detail={false} onClick={() => setOpen(s.businessId)} lines="full">
                  <IonLabel className="ion-text-wrap">
                    <h2>
                      {s.name} <IonBadge color={STATUS[s.aiStatus]!.color}>{STATUS[s.aiStatus]!.text}</IonBadge> {s.suspended && <IonBadge color="danger">Suspended</IonBadge>}{' '}
                      {s.keepDeclined && <IonBadge color="medium">Declined keeping</IonBadge>} {s.staffTest && <IonBadge color="tertiary">Test account</IonBadge>}
                    </h2>
                    <p>
                      {s.ownerName ?? 'Owner'} · {phoneText(s.ownerPhone)} {s.city ? `· ${s.city}` : ''} · {s.planId}
                      {s.planEnds ? ` till ${s.planEnds.slice(0, 10)}` : ''}
                    </p>
                    <p>
                      {s.billsThisMonth} bills this month · last active {when(s.lastActive)}
                    </p>
                    <p>
                      AI: {s.aiCalls} calls · {credits(s.creditsUsed)} used · {s.creditsLeft == null ? '—' : credits(s.creditsLeft)} left · cost {rs(s.aiCostRs)} · revenue {rs(s.aiRevenueRs)} · margin {rs(s.marginRs)}
                    </p>
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>
          </>
        )}
        <SellerPage id={open} me={me} onClose={() => (setOpen(null), load())} />
      </IonContent>
    </IonModal>
  );
}

function SellerPage({ id, me, onClose }: { id: string | null; me: AdminMe; onClose: () => void }) {
  const [d, setD] = useState<SellerDetail | null>(null);
  const [form, setForm] = useState<{ credits: string; addType: AddType; reason: string; paymentRef: string; amount: string } | null>(null);
  const [callOpen, setCallOpen] = useState<Awaited<ReturnType<typeof adminApi.call>> | null>(null);
  const [toast] = useIonToast();
  const [alert] = useIonAlert();
  const fail = useCallback((e: unknown) => void toast({ message: errorMessage(e), duration: 3000, color: 'danger' }), [toast]);
  const can = (p: string) => me.perms.includes(p);
  useEffect(() => {
    setD(null);
    if (id) void adminApi.seller(id).then(setD).catch(fail);
  }, [id, fail]);

  function setStatus(status: 'active' | 'paused' | 'off') {
    if (!d) return;
    void alert({
      header: status === 'active' ? 'Turn AI on again?' : status === 'off' ? 'Turn AI off for this account?' : 'Pause AI for this account?',
      inputs: [{ name: 'reason', placeholder: 'Reason (kept in the log)' }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'OK',
          handler: (v: { reason?: string }) => {
            if (!v.reason || v.reason.trim().length < 3) return false;
            void adminApi.aiStatus(d.store.businessId, status, v.reason.trim()).then(setD).catch(fail);
            return true;
          },
        },
      ],
    });
  }

  async function addCredits() {
    if (!d || !form) return;
    try {
      const r = await adminApi.addCredits(d.store.businessId, {
        credits: Number(form.credits),
        addType: form.addType,
        reason: form.reason.trim(),
        paymentRef: form.paymentRef.trim() || null,
        amountPaise: form.amount ? Math.round(Number(form.amount) * 100) : null,
      });
      void toast({ message: r.status === 'added' ? 'Credits added' : 'Above your limit: waiting for approval', duration: 2500, color: r.status === 'added' ? 'success' : 'warning' });
      setForm(null);
      setD(await adminApi.seller(d.store.businessId));
    } catch (e) {
      fail(e);
    }
  }

  return (
    <IonModal isOpen={!!id} onDidDismiss={onClose} className="wide-modal">
      <IonHeader>
        <IonToolbar>
          <IonTitle>{d?.store.name ?? ''}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>Close</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        {!d ? (
          <IonSpinner />
        ) : (
          <>
            <p>
              {d.owner?.name ?? 'Owner'} · {phoneText(d.owner?.phone ?? null)} · {[d.store.city, d.store.state].filter(Boolean).join(', ')} · since {d.store.createdAt.slice(0, 10)}
            </p>
            <h3>App use</h3>
            <p>
              Bills: {d.appUse.billsThisMonth} this month · {d.appUse.billsLastMonth} last month · {d.appUse.billsTotal} total · {d.appUse.items} items · {d.appUse.customers} customers · active {d.appUse.activeDays30} of 30 days
            </p>
            <p className="section-note">
              Stores of this owner: {d.stores.map((s) => `${s.name} (${s.planId}${s.planEnds ? ` till ${s.planEnds.slice(0, 10)}` : ''})`).join(' · ')}
            </p>
            <p className="section-note">People: {d.people.map((p) => `${p.name ?? phoneText(p.phone)} (${p.role}${p.active ? '' : ', paused'})`).join(' · ')}</p>
            <p className="section-note">Phones: {d.devices.map((x) => `${x.device ?? x.client} ${x.appVersion ?? ''} ${when(x.lastSeenAt)}`).join(' · ') || '—'}</p>

            <h3>
              AI <IonBadge color={STATUS[d.ai.status]!.color}>{STATUS[d.ai.status]!.text}</IonBadge>
            </h3>
            {d.ai.balance && (
              <p>
                Balance {credits(d.ai.balance.total)}: free {credits(d.ai.balance.free)} of {credits(d.ai.monthlyCredits)} · given {credits(d.ai.balance.bonus)} · bought {credits(d.ai.balance.paid)}
              </p>
            )}
            <p>
              This month: {credits(d.ai.month.credits)} credits · cost {rs(d.ai.month.costRs)} · revenue {rs(d.ai.month.revenueRs)} · margin {rs(d.ai.month.marginRs)}
            </p>
            {d.ai.paused && <p className="text-danger">Paused: {Object.entries(d.ai.paused).map(([k, v]) => `${k} ${String(v)}`).join(' · ')}</p>}
            {d.ai.daily.length > 0 && (
              <p className="section-note">
                Last 30 days: {d.ai.daily.map((x) => `${x.day.slice(5)} ${x.feature} ${credits(x.credits)}`).join(' · ')}
              </p>
            )}
            <IonButtons>
              {can('ai.pause') && d.ai.status !== 'active' && <IonButton onClick={() => setStatus('active')}>Turn AI on</IonButton>}
              {can('ai.pause') && d.ai.status === 'active' && <IonButton onClick={() => setStatus('paused')}>Pause AI</IonButton>}
              {can('ai.pause') && d.ai.status !== 'off' && (
                <IonButton color="danger" onClick={() => setStatus('off')}>
                  Turn AI off
                </IonButton>
              )}
              {can('credits.add') && <IonButton onClick={() => setForm({ credits: '', addType: 'fault_fix', reason: '', paymentRef: '', amount: '' })}>Add credits</IonButton>}
            </IonButtons>
            {can('staff.test') && (
              <IonItem lines="none">
                <IonToggle checked={d.ai.staffTest} onIonChange={(e) => void adminApi.staffTest(d.store.businessId, e.detail.checked).then(setD).catch(fail)}>
                  ApnaGalla test account (free AI, out of revenue)
                </IonToggle>
              </IonItem>
            )}

            {form && (
              <IonCard>
                <IonCardContent>
                  <SelectField
                    label="Type"
                    value={form.addType}
                    options={(Object.keys(ADD_TYPE_LABEL) as AddType[]).map((k) => ({ value: k, label: ADD_TYPE_LABEL[k] }))}
                    onChange={(addType) => setForm({ ...form, addType })}
                  />
                  <TextField label="Credits" inputmode="decimal" value={form.credits} onChange={(v) => setForm({ ...form, credits: v })} />
                  <TextField label="Reason" value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} />
                  {form.addType === 'paid_offline' && (
                    <>
                      <TextField label="Payment reference (UTR, receipt)" value={form.paymentRef} onChange={(v) => setForm({ ...form, paymentRef: v })} />
                      <TextField label="Amount received ₹ (with GST; blank = list price)" inputmode="decimal" value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} />
                    </>
                  )}
                  <p className="section-note">Support testing: up to 10, once per seller. Above your role’s limit, it waits for approval.</p>
                  <IonButton disabled={!(Number(form.credits) > 0) || form.reason.trim().length < 5} onClick={() => void addCredits()}>
                    Add
                  </IonButton>
                  <IonButton fill="clear" onClick={() => setForm(null)}>
                    Cancel
                  </IonButton>
                </IonCardContent>
              </IonCard>
            )}

            {d.seesCalls && (
              <IonList>
                <IonListHeader>
                  <IonLabel>AI calls (whole account)</IonLabel>
                </IonListHeader>
                {d.calls.map((c) => (
                  <IonItem key={c.id} button detail={false} onClick={() => void adminApi.call(c.id).then(setCallOpen).catch(fail)}>
                    <IonLabel className="ion-text-wrap">
                      <h3>
                        {c.feature} · {c.result} {c.inputKept && <IonBadge color="medium">input kept</IonBadge>}
                      </h3>
                      <p>
                        {when(c.at)} · {c.name ?? ''} ({c.role}) · {c.device ?? ''} {c.platform ?? ''} {c.appVersion ?? ''} {c.ip ? `· ${c.ip}` : ''}
                      </p>
                      <p>
                        {c.model ?? ''} · {c.tokens ? `${c.tokens.input ?? 0} in / ${c.tokens.output ?? 0} out` : ''} · {c.requestId ?? ''} {c.error ? `· ${c.error}` : ''}
                      </p>
                    </IonLabel>
                    <IonNote slot="end">
                      {credits(c.credits)} · {rs(c.costRs)}
                    </IonNote>
                  </IonItem>
                ))}
              </IonList>
            )}

            <IonList>
              <IonListHeader>
                <IonLabel>Credits</IonLabel>
              </IonListHeader>
              {d.ledger.map((l) => (
                <IonItem key={l.id}>
                  <IonLabel className="ion-text-wrap">
                    <h3>
                      {l.kind}
                      {l.addType ? ` · ${ADD_TYPE_LABEL[l.addType as AddType] ?? l.addType}` : ''} · {l.pool}
                    </h3>
                    <p>
                      {when(l.at)} {l.actorName ? `· by ${l.actorName}` : ''} {l.reason ? `· ${l.reason}` : ''}
                    </p>
                  </IonLabel>
                  <IonNote slot="end">{l.credits > 0 ? `+${credits(l.credits)}` : credits(l.credits)}</IonNote>
                </IonItem>
              ))}
              {d.requests.map((r) => (
                <IonItem key={r.id}>
                  <IonLabel className="ion-text-wrap">
                    Request: {r.credits} {ADD_TYPE_LABEL[r.addType as AddType] ?? r.addType} · {r.status} · {r.reason}
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>

            <IonList>
              <IonListHeader>
                <IonLabel>Consents</IonLabel>
              </IonListHeader>
              {d.consents.map((c, i) => (
                <IonItem key={i}>
                  <IonLabel className="ion-text-wrap">
                    {c.name ?? c.userId} · version {c.version} · ₹{c.pricePaise / 100}/credit · {c.keepInput ? 'keeps input 30 days' : 'declined keeping'} · {c.device ?? ''} · {when(c.at)}
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>
          </>
        )}
        <IonModal isOpen={!!callOpen} onDidDismiss={() => setCallOpen(null)}>
          <IonContent className="ion-padding">
            {callOpen && (
              <>
                <h2>
                  {callOpen.feature} · {callOpen.result}
                </h2>
                <p>
                  {when(callOpen.at)} · {callOpen.device ?? ''} · {callOpen.ip ?? ''} · {callOpen.requestId ?? ''}
                </p>
                <p>
                  {credits(callOpen.credits)} credits · cost ₹{(callOpen.costPaise / 100).toFixed(2)} · {callOpen.model ?? ''}
                </p>
                {callOpen.input?.base64 && <img className="ai-input" src={`data:${callOpen.input.mediaType ?? 'image/jpeg'};base64,${callOpen.input.base64}`} alt="Sent to AI" />}
                {callOpen.input?.text && <pre className="ai-input-text">{callOpen.input.text}</pre>}
                <h3>What it produced</h3>
                <pre className="ai-input-text">{JSON.stringify(callOpen.output, null, 2)}</pre>
                <IonButton expand="block" onClick={() => setCallOpen(null)}>
                  Close
                </IonButton>
              </>
            )}
          </IonContent>
        </IonModal>
      </IonContent>
    </IonModal>
  );
}
