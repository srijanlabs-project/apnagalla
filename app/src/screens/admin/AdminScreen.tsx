import {
  IonBadge,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonNote,
  IonPage,
  IonSearchbar,
  IonSpinner,
  IonTitle,
  IonToolbar,
  useIonAlert,
  useIonToast,
} from '@ionic/react';
import AdminBilling from './AdminBilling';
import AdminCatalog from './AdminCatalog';
import AdminCrashes from './AdminCrashes';
import AdminDownload from './AdminDownload';
import AdminSellers, { AdminTotals } from './AdminSellers';
import { AdminActivity, AdminAiSettings, AdminCredits, AdminTeam } from './AdminTeamPanels';
import { adminApi, type AdminMe } from './adminApi';
import { formatIndianMobile, type AdminStoreDto, type AuditEntryDto } from '@invoice/shared';
import { useCallback, useEffect, useState } from 'react';
import { SelectField, TextField } from '../../components/Fields';
import { api, errorMessage } from '../../lib/api';
import { t } from '../../lib/i18n';

/** Sign-up to first bill, as "12 min", "3 h" or "2 days". */
const gap = (from: string, to: string | null) => {
  if (!to) return t('no bill yet');
  const min = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000));
  return min < 120 ? t('{n} min', { n: min }) : min < 2880 ? t('{n} h', { n: Math.round(min / 60) }) : t('{n} days', { n: Math.round(min / 1440) });
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/**
 * ApnaGalla's admin panel (web, /admin; only numbers in the server's ADMIN_PHONES): every store
 * with its owner and activity; create a store for an owner; suspend / reactivate; audit trail.
 */
export default function AdminScreen() {
  const [billing, setBilling] = useState(false);
  const [catalog, setCatalog] = useState(false);
  const [crashes, setCrashes] = useState(false);
  const [download, setDownload] = useState(false);
  const [me, setMe] = useState<AdminMe | null>(null);
  const [panel, setPanel] = useState<'sellers' | 'credits' | 'ai' | 'team' | 'activity' | null>(null);
  const can = (...p: string[]) => !!me && p.some((x) => me.perms.includes(x));
  const [planFor, setPlanFor] = useState<AdminStoreDto | null>(null);
  const [planForm, setPlanForm] = useState({ planId: 'dukan', months: 12, days: 30 });
  const [toast] = useIonToast();
  const [alert] = useIonAlert();
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ stores: AdminStoreDto[]; activeDevices: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', ownerPhone: '', city: '' });
  const [trail, setTrail] = useState<{ store: AdminStoreDto; entries: AuditEntryDto[] } | null>(null);
  const fail = useCallback((e: unknown) => void toast({ message: errorMessage(e), duration: 3000, color: 'danger' }), [toast]);

  const load = useCallback(() => {
    api
      .adminStores(q.trim() || undefined)
      .then(setData)
      .catch(fail);
  }, [q, fail]);

  useEffect(() => void adminApi.me().then(setMe).catch(() => setMe(null)), []);
  useEffect(() => {
    if (me && !me.perms.includes('sellers.view')) return;
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load, me]);

  function suspend(s: AdminStoreDto) {
    void alert({
      header: t('Suspend {store}?', { store: s.name }),
      message: t('Everyone in this store is blocked at once, on every phone, until you reactivate it.'),
      inputs: [{ name: 'reason', placeholder: t('Reason (shown in the audit log)') }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Suspend'),
          role: 'destructive',
          handler: (v: { reason?: string }) => {
            if (!v.reason?.trim()) return false;
            void api.adminSuspend(s.id, v.reason.trim()).then(load).catch(fail);
            return true;
          },
        },
      ],
    });
  }

  async function create() {
    try {
      await api.adminCreateStore({ name: form.name.trim(), ownerPhone: form.ownerPhone, city: form.city.trim() || undefined });
      setCreating(false);
      setForm({ name: '', ownerPhone: '', city: '' });
      void toast({ message: t('Store created. The owner logs in with this number.'), duration: 2500, color: 'success' });
      load();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('ApnaGalla admin')}</IonTitle>
          <IonButtons slot="end">
            {can('sellers.view') && <IonButton onClick={() => setPanel('sellers')}>{t('Sellers and AI')}</IonButton>}
            {can('reports') && !can('sellers.view') && <IonButton onClick={() => setPanel('sellers')}>{t('Totals')}</IonButton>}
            {can('credits.add', 'credits.approve', 'reports') && <IonButton onClick={() => setPanel('credits')}>{t('Credits')}</IonButton>}
            {can('ai.settings.price', 'ai.settings.ops') && <IonButton onClick={() => setPanel('ai')}>{t('AI settings')}</IonButton>}
            {can('team.manage') && <IonButton onClick={() => setPanel('team')}>{t('Team')}</IonButton>}
            {me && <IonButton onClick={() => setPanel('activity')}>{t('Activity')}</IonButton>}
            {can('stores.create') && <IonButton onClick={() => setCreating(true)}>{t('New store')}</IonButton>}
            {can('plans.edit', 'coupons.edit', 'reports') && <IonButton onClick={() => setBilling(true)}>{t('Plans and codes')}</IonButton>}
            {can('catalog') && <IonButton onClick={() => setCatalog(true)}>{t('Product list')}</IonButton>}
            {can('errors') && <IonButton onClick={() => setCrashes(true)}>{t('Crashes')}</IonButton>}
            {can('releases') && <IonButton onClick={() => setDownload(true)}>{t('App download')}</IonButton>}
            <IonButton href="/app">{t('Back to app')}</IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonSearchbar value={q} onIonInput={(e) => setQ(String(e.detail.value ?? ''))} placeholder={t('Search store, phone or city')} />
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {me && !can('sellers.view') ? (
          <p className="section-note ion-padding">{t('Use the buttons above for what your role can do.')}</p>
        ) : !data ? (
          <div className="center-fill">
            <IonSpinner />
          </div>
        ) : (
          <>
            <p className="section-note ion-padding-horizontal">{t('{stores} stores · {devices} signed-in devices', { stores: data.stores.length, devices: data.activeDevices })}</p>
            <IonList>
              {data.stores.map((s) => (
                <IonItem key={s.id} lines="full">
                  <IonLabel>
                    <h2>
                      {s.name} {s.suspendedAt && <IonBadge color="danger">{t('Suspended')}</IonBadge>}
                    </h2>
                    <p>
                      {s.ownerName ?? t('Owner')} · {s.ownerPhone ? (s.ownerPhone.includes('•') ? s.ownerPhone : formatIndianMobile(s.ownerPhone)) : '—'}
                      {s.city ? ` · ${s.city}` : ''}
                    </p>
                    <p>{t('{members} people · {bills} bills · last active {when}', { members: s.members, bills: s.bills, when: when(s.lastActivity) })}</p>
                    <p>{t('First bill: {gap} after sign-up', { gap: gap(s.createdAt, s.firstBillAt) })}</p>
                    {s.suspendedReason && <p className="text-danger">{s.suspendedReason}</p>}
                  </IonLabel>
                  <IonButtons slot="end">
                    <IonButton size="small" onClick={() => setPlanFor(s)}>
                      {t('Plan')}
                    </IonButton>
                    <IonButton
                      size="small"
                      onClick={() =>
                        api
                          .adminAudit(s.id)
                          .then((r) => setTrail({ store: s, entries: r.entries }))
                          .catch(fail)
                      }
                    >
                      {t('Log')}
                    </IonButton>
                    {s.suspendedAt ? (
                      <IonButton size="small" color="success" onClick={() => void api.adminReactivate(s.id).then(load).catch(fail)}>
                        {t('Reactivate')}
                      </IonButton>
                    ) : (
                      <IonButton size="small" color="danger" onClick={() => suspend(s)}>
                        {t('Suspend')}
                      </IonButton>
                    )}
                  </IonButtons>
                </IonItem>
              ))}
            </IonList>
          </>
        )}

        {me && (
          <>
            {can('sellers.view') ? <AdminSellers isOpen={panel === 'sellers'} onClose={() => setPanel(null)} me={me} /> : <AdminTotals isOpen={panel === 'sellers'} onClose={() => setPanel(null)} />}
            <AdminCredits isOpen={panel === 'credits'} onClose={() => setPanel(null)} me={me} />
            <AdminAiSettings isOpen={panel === 'ai'} onClose={() => setPanel(null)} me={me} />
            <AdminTeam isOpen={panel === 'team'} onClose={() => setPanel(null)} />
            <AdminActivity isOpen={panel === 'activity'} onClose={() => setPanel(null)} />
          </>
        )}
        <AdminBilling isOpen={billing} onClose={() => setBilling(false)} />
        <AdminCatalog isOpen={catalog} onClose={() => setCatalog(false)} />
        <AdminCrashes isOpen={crashes} onClose={() => setCrashes(false)} />
        <AdminDownload isOpen={download} onClose={() => setDownload(false)} />
        <IonModal isOpen={!!planFor} onDidDismiss={() => setPlanFor(null)} initialBreakpoint={0.6} breakpoints={[0, 0.6, 1]}>
          <IonContent className="ion-padding">
            <h2>{planFor?.name}</h2>
            <p className="section-note">{t('For a store that paid by UPI, cash or bank. Months add to the end of the same plan if it is still running; days count from today (0 days ends the paid period).')}</p>
            <SelectField
              label={t('Plan')}
              value={planForm.planId}
              options={[
                { value: 'dukan', label: t('Dukan') },
                { value: 'pro', label: t('Dukan Pro') },
                { value: 'free', label: t('Free') },
              ]}
              onChange={(planId) => setPlanForm((f) => ({ ...f, planId }))}
            />
            <SelectField
              label={t('Paid for')}
              value={String(planForm.months)}
              options={[
                { value: '6', label: t('6 months') },
                { value: '12', label: t('12 months') },
                { value: '36', label: t('36 months') },
                { value: '0', label: t('Days from today') },
              ]}
              onChange={(m) => setPlanForm((f) => ({ ...f, months: Number(m) }))}
            />
            {planForm.months === 0 && (
              <TextField label={t('Days from today')} inputmode="numeric" value={String(planForm.days)} onChange={(d) => setPlanForm((f) => ({ ...f, days: Number(d.replace(/\D/g, '')) || 0 }))} />
            )}
            <IonButton
              expand="block"
              disabled={!planForm.planId}
              onClick={() =>
                void api
                  .adminSetStorePlan(planFor!.id, planForm.planId, planForm.months ? { months: planForm.months } : { days: planForm.days })
                  .then((r) => toast({ message: t('{plan}: {state}, {n} days left', { plan: r.status.planName, state: r.status.state, n: r.status.daysLeft ?? 0 }), duration: 2500 }))
                  .then(() => setPlanFor(null))
                  .catch(fail)
              }
            >
              {t('Save')}
            </IonButton>
          </IonContent>
        </IonModal>
        <IonModal isOpen={creating} onDidDismiss={() => setCreating(false)}>
          <IonHeader>
            <IonToolbar>
              <IonButtons slot="start">
                <IonButton onClick={() => setCreating(false)}>{t('Cancel')}</IonButton>
              </IonButtons>
              <IonTitle>{t('New store')}</IonTitle>
              <IonButtons slot="end">
                <IonButton strong disabled={!form.name.trim() || form.ownerPhone.replace(/\D/g, '').length < 10} onClick={() => void create()}>
                  {t('Create')}
                </IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <TextField label={t('Store name')} required value={form.name} onChange={(name) => setForm((f) => ({ ...f, name }))} />
            <TextField label={t('Owner mobile number')} type="tel" inputmode="tel" required value={form.ownerPhone} onChange={(ownerPhone) => setForm((f) => ({ ...f, ownerPhone }))} />
            <TextField label={t('City')} value={form.city} onChange={(city) => setForm((f) => ({ ...f, city }))} />
            <p className="section-note">{t('The owner logs in with this number (OTP) and finds the store ready.')}</p>
          </IonContent>
        </IonModal>

        <IonModal isOpen={!!trail} onDidDismiss={() => setTrail(null)}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>{trail?.store.name}</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setTrail(null)}>{t('Close')}</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent>
            <IonList>
              {trail?.entries.length === 0 && <IonNote className="ion-padding">{t('Nothing recorded yet.')}</IonNote>}
              {trail?.entries.map((e, i) => (
                <IonItem key={i} lines="full">
                  <IonLabel className="ion-text-wrap">
                    <h3>{e.action}</h3>
                    <p>
                      {when(e.at)} · {e.actorName ?? (e.actorPhone ? formatIndianMobile(e.actorPhone) : '—')}
                    </p>
                    {e.detail && (
                      <p>
                        {Object.entries(e.detail)
                          .map(([k, v]) => `${k}: ${String(v)}`)
                          .join(' · ')}
                      </p>
                    )}
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>
          </IonContent>
        </IonModal>
      </IonContent>
    </IonPage>
  );
}
