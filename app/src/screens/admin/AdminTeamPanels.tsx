import { IonButton, IonButtons, IonCheckbox, IonContent, IonHeader, IonItem, IonLabel, IonList, IonListHeader, IonModal, IonNote, IonTitle, IonToggle, IonToolbar, useIonToast } from '@ionic/react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { SelectField, TextField } from '../../components/Fields';
import { errorMessage } from '../../lib/api';
import { credits } from '../../lib/aiCredits';
import { ADD_TYPE_LABEL, ROLE_LABEL, adminApi, type AddType, type AdminMe, type CreditRequest, type TeamMember, type TeamRole } from './adminApi';

const thisMonth = () => new Date().toISOString().slice(0, 7);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function Panel({ isOpen, onClose, title, children }: { isOpen: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose} className="wide-modal">
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>Close</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">{children}</IonContent>
    </IonModal>
  );
}

function useFail() {
  const [toast] = useIonToast();
  return useCallback((e: unknown) => void toast({ message: errorMessage(e), duration: 3000, color: 'danger' }), [toast]);
}

/** Credits waiting for approval, and every credit ApnaGalla added (by member, type, month). */
export function AdminCredits({ isOpen, onClose, me }: { isOpen: boolean; onClose: () => void; me: AdminMe }) {
  const fail = useFail();
  const [reqs, setReqs] = useState<CreditRequest[]>([]);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof adminApi.added>>['rows']>([]);
  const [f, setF] = useState({ type: '', month: thisMonth(), actor: '' });
  const approver = me.perms.includes('credits.approve');
  useEffect(() => {
    if (!isOpen) return;
    void adminApi.requests().then((r) => setReqs(r.requests)).catch(fail);
  }, [isOpen, fail]);
  useEffect(() => {
    if (!isOpen) return;
    void adminApi
      .added({ type: f.type || undefined, month: f.month || undefined, actor: f.actor || undefined })
      .then((r) => setRows(r.rows))
      .catch(fail);
  }, [isOpen, f, fail]);
  const total = rows.reduce((s, r) => s + r.credits, 0);
  return (
    <Panel isOpen={isOpen} onClose={onClose} title="Credits added by ApnaGalla">
      <IonList>
        <IonListHeader>
          <IonLabel>Waiting for approval ({reqs.length})</IonLabel>
        </IonListHeader>
        {reqs.map((r) => (
          <IonItem key={r.id}>
            <IonLabel className="ion-text-wrap">
              <h3>
                {r.credits} · {ADD_TYPE_LABEL[r.addType as AddType] ?? r.addType} · {r.ownerName ?? r.ownerUserId}
              </h3>
              <p>
                {when(r.at)} · {r.reason} {r.paymentRef ? `· ${r.paymentRef}` : ''}
              </p>
            </IonLabel>
            {approver && (
              <IonButtons slot="end">
                <IonButton color="success" onClick={() => void adminApi.decide(r.id, true).then((x) => setReqs(x.requests)).catch(fail)}>
                  Approve
                </IonButton>
                <IonButton color="danger" onClick={() => void adminApi.decide(r.id, false).then((x) => setReqs(x.requests)).catch(fail)}>
                  Reject
                </IonButton>
              </IonButtons>
            )}
          </IonItem>
        ))}
      </IonList>
      <h3>Added</h3>
      <SelectField
        label="Type"
        value={f.type}
        options={[{ value: '', label: 'All types' }, ...(Object.keys(ADD_TYPE_LABEL) as AddType[]).map((k) => ({ value: k, label: ADD_TYPE_LABEL[k] }))]}
        onChange={(type) => setF({ ...f, type })}
      />
      <TextField label="Month" type="month" value={f.month} onChange={(month) => setF({ ...f, month })} />
      <TextField label="Team member phone (+91…)" value={f.actor} onChange={(actor) => setF({ ...f, actor })} />
      <p className="section-note">
        {rows.length} adds · {credits(total)} credits
      </p>
      <IonList>
        {rows.map((r) => (
          <IonItem key={r.id}>
            <IonLabel className="ion-text-wrap">
              <h3>
                {ADD_TYPE_LABEL[r.addType as AddType] ?? r.addType} · {r.store ?? r.ownerName ?? ''}
              </h3>
              <p>
                {when(r.at)} · by {r.by ?? '—'} · {r.reason ?? ''}
              </p>
            </IonLabel>
            <IonNote slot="end">+{credits(r.credits)}</IonNote>
          </IonItem>
        ))}
      </IonList>
    </Panel>
  );
}

const NUM_FIELDS: [string, string, 'price' | 'ops'][] = [
  ['pricePerCreditPaise', 'Price per credit (paise, before GST)', 'price'],
  ['costPerCreditPaise', 'AI cost per credit (paise)', 'price'],
  ['usdToInr', '$ → ₹ rate', 'price'],
  ['gstPct', 'GST %', 'price'],
  ['welcome', 'Welcome credits (once per account)', 'price'],
  ['minPack', 'Smallest recharge (credits)', 'price'],
  ['lowBalance', 'Low-balance notice below (credits)', 'price'],
  ['keepDays', 'Keep inputs (days)', 'ops'],
];

/** ₹ per credit, $→₹, model prices, monthly credits (Commercial); spike limits and keeping (Operations). */
export function AdminAiSettings({ isOpen, onClose, me }: { isOpen: boolean; onClose: () => void; me: AdminMe }) {
  const fail = useFail();
  const [toast] = useIonToast();
  const [s, setS] = useState<Record<string, unknown> | null>(null);
  const [patch, setPatch] = useState<Record<string, unknown>>({});
  useEffect(() => {
    if (isOpen) void adminApi.aiSettings().then((v) => (setS(v), setPatch({}))).catch(fail);
  }, [isOpen, fail]);
  if (!s)
    return (
      <Panel isOpen={isOpen} onClose={onClose} title="AI settings">
        {null}
      </Panel>
    );
  const v = { ...s, ...patch } as Record<string, unknown> & { monthly: { pro: number; dukan: number }; spike: Record<string, number>; prices: Record<string, { input: number; output: number }>; packs: number[] };
  const canPrice = me.perms.includes('ai.settings.price');
  const canOps = me.perms.includes('ai.settings.ops');
  const num = (x: string) => Number(x.replace(/[^\d.]/g, ''));
  async function save() {
    try {
      const r = await adminApi.saveAiSettings(patch);
      setS(r);
      setPatch({});
      void toast({ message: 'Saved. A change of price or monthly credits asks every login for consent again.', duration: 3000, color: 'success' });
    } catch (e) {
      fail(e);
    }
  }
  return (
    <Panel isOpen={isOpen} onClose={onClose} title="AI settings">
      <IonItem lines="none">
        <IonToggle disabled={!canPrice} checked={!!v.enabled} onIonChange={(e) => setPatch({ ...patch, enabled: e.detail.checked })}>
          Charge credits (off = shadow mode: costs recorded, nothing charged)
        </IonToggle>
      </IonItem>
      {NUM_FIELDS.map(([k, label, need]) => (
        <TextField key={k} label={label} inputmode="decimal" disabled={need === 'price' ? !canPrice : !canOps} value={String(v[k] ?? '')} onChange={(x) => setPatch({ ...patch, [k]: num(x) })} />
      ))}
      <TextField label="Monthly credits: Dukan Pro" inputmode="numeric" disabled={!canPrice} value={String(v.monthly.pro)} onChange={(x) => setPatch({ ...patch, monthly: { ...v.monthly, pro: num(x) } })} />
      <TextField label="Monthly credits: Dukan" inputmode="numeric" disabled={!canPrice} value={String(v.monthly.dukan)} onChange={(x) => setPatch({ ...patch, monthly: { ...v.monthly, dukan: num(x) } })} />
      <TextField
        label="Packs (credits, comma separated)"
        disabled={!canPrice}
        value={v.packs.join(', ')}
        onChange={(x) => setPatch({ ...patch, packs: x.split(',').map((n) => num(n)).filter((n) => n > 0) })}
      />
      <h3>Model prices ($ per million tokens)</h3>
      {Object.entries(v.prices).map(([m, p]) => (
        <div key={m} className="two-col">
          <TextField label={`${m} input`} inputmode="decimal" disabled={!canPrice} value={String(p.input)} onChange={(x) => setPatch({ ...patch, prices: { ...v.prices, [m]: { ...p, input: num(x) } } })} />
          <TextField label={`${m} output`} inputmode="decimal" disabled={!canPrice} value={String(p.output)} onChange={(x) => setPatch({ ...patch, prices: { ...v.prices, [m]: { ...p, output: num(x) } } })} />
        </div>
      ))}
      <h3>Spike guard</h3>
      {(
        [
          ['hourCredits', 'Pause above credits in 1 hour'],
          ['usualMultiple', 'Pause above × usual daily use'],
          ['usualMin', '… and at least credits today'],
          ['burstCalls', 'Pause at AI calls in a burst'],
          ['burstMinutes', 'Burst window (minutes)'],
        ] as const
      ).map(([k, label]) => (
        <TextField key={k} label={label} inputmode="decimal" disabled={!canOps} value={String(v.spike[k] ?? '')} onChange={(x) => setPatch({ ...patch, spike: { ...v.spike, [k]: num(x) } })} />
      ))}
      <p className="section-note">Consent wording version {String(v.consentVersion)}.</p>
      <IonButton expand="block" disabled={!Object.keys(patch).length} onClick={() => void save()}>
        Save
      </IonButton>
    </Panel>
  );
}

/** Team members by phone with their roles; Owners come from the server and can't be changed here. */
export function AdminTeam({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const fail = useFail();
  const [data, setData] = useState<{ members: TeamMember[]; roles: TeamRole[] } | null>(null);
  const [edit, setEdit] = useState<{ phone: string; name: string; roles: TeamRole[]; partnerCode: string; active: boolean; isNew: boolean } | null>(null);
  useEffect(() => {
    if (isOpen) void adminApi.team().then(setData).catch(fail);
  }, [isOpen, fail]);
  async function save() {
    if (!edit) return;
    try {
      setData(await adminApi.saveMember({ phone: edit.phone, name: edit.name.trim(), roles: edit.roles, partnerCode: edit.partnerCode.trim() || null, active: edit.active }));
      setEdit(null);
    } catch (e) {
      fail(e);
    }
  }
  return (
    <Panel isOpen={isOpen} onClose={onClose} title="Team">
      <IonButton onClick={() => setEdit({ phone: '', name: '', roles: ['support'], partnerCode: '', active: true, isNew: true })}>Add a member</IonButton>
      {edit && (
        <div className="edit-box">
          <TextField label="Mobile number" type="tel" disabled={!edit.isNew} value={edit.phone} onChange={(phone) => setEdit({ ...edit, phone })} />
          <TextField label="Name" value={edit.name} onChange={(name) => setEdit({ ...edit, name })} />
          {(data?.roles ?? []).map((r) => (
            <IonItem key={r} lines="none">
              <IonCheckbox
                checked={edit.roles.includes(r)}
                onIonChange={(e) => setEdit({ ...edit, roles: e.detail.checked ? [...edit.roles, r] : edit.roles.filter((x) => x !== r) })}
              >
                {ROLE_LABEL[r]}
              </IonCheckbox>
            </IonItem>
          ))}
          {edit.roles.includes('sales') && <TextField label="Partner code (their own sellers)" value={edit.partnerCode} onChange={(partnerCode) => setEdit({ ...edit, partnerCode })} />}
          <IonItem lines="none">
            <IonToggle checked={edit.active} onIonChange={(e) => setEdit({ ...edit, active: e.detail.checked })}>
              Active (off signs them out at once)
            </IonToggle>
          </IonItem>
          <IonButton disabled={!edit.name.trim() || edit.phone.replace(/\D/g, '').length < 10} onClick={() => void save()}>
            Save
          </IonButton>
          <IonButton fill="clear" onClick={() => setEdit(null)}>
            Cancel
          </IonButton>
        </div>
      )}
      <IonList>
        {data?.members.map((m) => (
          <IonItem key={m.phone} button={!m.owner} detail={false} onClick={() => !m.owner && setEdit({ phone: m.phone, name: m.name, roles: m.roles, partnerCode: m.partnerCode ?? '', active: m.active, isNew: false })}>
            <IonLabel className="ion-text-wrap">
              <h3>
                {m.name} · {m.phone} {!m.active && '(off)'}
              </h3>
              <p>
                {m.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')}
                {m.partnerCode ? ` · ${m.partnerCode}` : ''} · last seen {when(m.lastSeenAt)}
              </p>
            </IonLabel>
          </IonItem>
        ))}
      </IonList>
      <p className="section-note">Team members sign in on the web with OTP; sign-in lasts 12 hours. Owners are the numbers in ADMIN_PHONES on the server.</p>
    </Panel>
  );
}

/** Everything the team did in Admin (own actions only, unless the role sees all). Never edited. */
export function AdminActivity({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const fail = useFail();
  const [rows, setRows] = useState<Awaited<ReturnType<typeof adminApi.activity>>['rows']>([]);
  const [actor, setActor] = useState('');
  useEffect(() => {
    if (isOpen) void adminApi.activity({ actor: actor.trim() || undefined }).then((r) => setRows(r.rows)).catch(fail);
  }, [isOpen, actor, fail]);
  return (
    <Panel isOpen={isOpen} onClose={onClose} title="Team activity">
      <TextField label="Team member phone (+91…)" value={actor} onChange={setActor} />
      <IonList>
        {rows.map((r) => (
          <IonItem key={r.id}>
            <IonLabel className="ion-text-wrap">
              <h3>{r.action}</h3>
              <p>
                {when(r.at)} · {r.actorPhone ?? ''} {r.ip ? `· ${r.ip}` : ''} {r.businessId ? `· store ${r.businessId.slice(0, 8)}` : ''}
              </p>
              {r.detail && <p className="section-note">{JSON.stringify(r.detail).slice(0, 400)}</p>}
            </IonLabel>
          </IonItem>
        ))}
      </IonList>
    </Panel>
  );
}
