import { IonButton, IonButtons, IonContent, IonHeader, IonModal, IonSearchbar, IonSegment, IonSegmentButton, IonLabel, IonTitle, IonToolbar, useIonRouter, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import ImagePicker from '../../components/ImagePicker';
import { SECTION_LABEL } from '../../lib/catalog';
import { useCategories } from '../../lib/categories';
import { db, type Item } from '../../lib/db';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { addStarter, newKeyItem, putOnKeys, starterItems } from '../../lib/keySetup';
import { starterCount, starterFor, type StarterTab } from '../../lib/starterKeys';
import type { SaleCtx } from './saleTypes';

const paise = (v: string) => Math.round(Number(v || 0) * 100);
const fail = (toast: ReturnType<typeof useIonToast>[0]) => (e: unknown) => void toast({ message: e instanceof Error ? e.message : t('Something went wrong'), duration: 2500, color: 'danger' });

/** First time: how to fill the keys (shown in place of the keys until something is put on them). */
export function KeySetup({ c, onPick, onNew, onStarter, onLater }: { c: SaleCtx; onPick: () => void; onNew: () => void; onStarter: () => void; onLater: () => void }) {
  const router = useIonRouter();
  const starter = starterFor(c.settings.catalogSections);
  const owner = c.actor.role === 'owner';
  return (
    <div className="fk-setup">
      <h3>{t('Set up your keys')}</h3>
      <p>{t('Choose the items you sell most. Only they show as keys; search still finds every item.')}</p>
      {starter && owner && (
        <button type="button" className="fk-opt best" onClick={onStarter}>
          <span className="ic">🛒</span>
          <span>
            <b>{t('Ready-made keys for your shop')}</b>
            <small>{t('Common items for your shop type ({kind}) in tabs. You only check the prices.', { kind: SECTION_LABEL[starter.section]() })}</small>
          </span>
        </button>
      )}
      <button type="button" className="fk-opt" onClick={onPick}>
        <span className="ic">☑️</span>
        <span>
          <b>{t('Pick from my items')}</b>
          <small>{t('Tick the items that go on the keys.')}</small>
        </span>
      </button>
      <button type="button" className="fk-opt" onClick={onNew}>
        <span className="ic">➕</span>
        <span>
          <b>{t('Add new items')}</b>
          <small>{t('Name, price and versions (sizes, brands) right here.')}</small>
        </span>
      </button>
      <button type="button" className="fk-opt" onClick={() => router.push('/tabs/items/import')}>
        <span className="ic">📄</span>
        <span>
          <b>{t('Upload Excel')}</b>
          <small>{t('Put "Yes" in the Counter key column for the items on the keys.')}</small>
        </span>
      </button>
      <button type="button" className="fk-later" onClick={onLater}>
        {t('Later, show all my items')}
      </button>
    </div>
  );
}

/** Ready-made keys for the shop type: untick tabs, check prices, add. */
export function StarterSheet({ c, open, onClose }: { c: SaleCtx; open: boolean; onClose: () => void }) {
  const [toast] = useIonToast();
  const cats = useCategories(c.actor.businessId);
  const starter = starterFor(c.settings.catalogSections);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState<string | null>(null);
  const [prices, setPrices] = useState<Map<string, number>>(new Map());
  const [busy, setBusy] = useState(false);
  if (!starter) return null;
  const chosen = starter.tabs.filter((x) => !off.has(x.tab));
  const count = chosen.reduce((a, x) => a + starterCount(x), 0);
  const flip = (tab: string) => setOff((s) => (s.has(tab) ? new Set([...s].filter((x) => x !== tab)) : new Set([...s, tab])));
  const add = async () => {
    setBusy(true);
    try {
      const all = await db.items.where('businessId').equals(c.actor.businessId).toArray();
      const r = await addStarter(c.actor, cats, chosen, prices, all, c.settings.defaultTaxPct);
      void toast({ message: t('{n} items added to the keys', { n: r.made + r.marked }), duration: 2000, color: 'success' });
      onClose();
    } catch (e) {
      fail(toast)(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <IonModal isOpen={open} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton onClick={onClose}>{t('Close')}</IonButton>
          </IonButtons>
          <IonTitle>{t('{kind} keys', { kind: SECTION_LABEL[starter.section]() })}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding fk-sheet">
        <p className="fk-hint">{t('Untick what you do not sell. Tap a tab to check its prices.')}</p>
        {starter.tabs.map((x) => (
          <StarterTabRow key={x.tab} tab={x} on={!off.has(x.tab)} open={shown === x.tab} onFlip={() => flip(x.tab)} onOpen={() => setShown(shown === x.tab ? null : x.tab)} prices={prices} setPrice={(k, v) => setPrices((m) => new Map(m).set(k, v))} />
        ))}
        <IonButton expand="block" className="fk-sheet-go" disabled={!count || busy} onClick={() => void add()}>
          {t('Add {n} items', { n: count })}
        </IonButton>
      </IonContent>
    </IonModal>
  );
}

function StarterTabRow({ tab, on, open, onFlip, onOpen, prices, setPrice }: { tab: StarterTab; on: boolean; open: boolean; onFlip: () => void; onOpen: () => void; prices: Map<string, number>; setPrice: (key: string, paise: number) => void }) {
  const rows = tab.rows.flatMap((r) => {
    const s = starterItems(r);
    return s.versions ? s.versions.map(([label, rate]) => ({ key: `${s.name} · ${label}`, name: `${s.name} · ${label}`, rate, unit: s.unit })) : [{ key: s.name, name: s.name, rate: s.rate!, unit: s.unit }];
  });
  return (
    <div className={`fk-st${on ? '' : ' off'}`}>
      <div className="fk-st-head">
        <button type="button" className={`fk-cb${on ? ' on' : ''}`} aria-label={tab.tab} onClick={onFlip}>
          {on ? '✓' : ''}
        </button>
        <button type="button" className="fk-st-name" onClick={onOpen}>
          <b>{tab.tab}</b>
          <small>
            {starterCount(tab)} · {tab.rows.slice(0, 3).map((r) => r[0]).join(', ')}
          </small>
          <span>{open ? '▴' : '▾'}</span>
        </button>
      </div>
      {open && (
        <div className="fk-st-prices">
          {rows.map((r) => (
            <label key={r.key}>
              <span>{r.name}</span>
              <span className="fk-in">
                ₹
                <input
                  inputMode="decimal"
                  defaultValue={((prices.get(r.key) ?? r.rate * 100) / 100).toString()}
                  onChange={(e) => setPrice(r.key, paise(e.target.value.replace(/[^\d.]/g, '')))}
                />
                {r.unit !== 'pcs' && <small>/{r.unit}</small>}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** "+ Add" on the keys: tick existing items, or make a new one (with versions) on the spot. */
export function AddKeys({ c, open, startNew, categoryId, tabName, onClose }: { c: SaleCtx; open: boolean; startNew: boolean; categoryId: string | null; tabName: string | null; onClose: () => void }) {
  const [seg, setSeg] = useState<'pick' | 'new'>(startNew ? 'new' : 'pick');
  return (
    <IonModal isOpen={open} onWillPresent={() => setSeg(startNew ? 'new' : 'pick')} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton onClick={onClose}>{t('Close')}</IonButton>
          </IonButtons>
          <IonTitle>{tabName ? t('Add to {tab}', { tab: tabName }) : t('Add keys')}</IonTitle>
        </IonToolbar>
        <IonToolbar>
          <IonSegment value={seg} onIonChange={(e) => setSeg(e.detail.value as 'pick' | 'new')}>
            <IonSegmentButton value="pick">
              <IonLabel>{t('Pick from my items')}</IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="new">
              <IonLabel>{t('New item')}</IonLabel>
            </IonSegmentButton>
          </IonSegment>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding fk-sheet">{seg === 'pick' ? <PickKeys c={c} categoryId={categoryId} tabName={tabName} onDone={onClose} /> : <NewKey c={c} categoryId={categoryId} onDone={onClose} />}</IonContent>
    </IonModal>
  );
}

function PickKeys({ c, categoryId, tabName, onDone }: { c: SaleCtx; categoryId: string | null; tabName: string | null; onDone: () => void }) {
  const [toast] = useIonToast();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const all = useLiveQuery(() => db.items.where('businessId').equals(c.actor.businessId).filter((i) => !i.deleted).toArray(), [c.actor.businessId]);
  // One row per product: a group stands for its versions.
  const rows = useMemo(() => {
    const list = all ?? [];
    const kids = new Map<string, Item[]>();
    for (const v of list) if (v.variantOf) kids.set(v.variantOf, [...(kids.get(v.variantOf) ?? []), v]);
    const s = q.trim().toLowerCase();
    return list
      .filter((i) => !i.variantOf && (!i.hasVariants || kids.has(i.id)))
      .filter((i) => !s || i.name.toLowerCase().includes(s))
      .map((i) => ({ item: i, versions: kids.get(i.id) ?? [], on: i.counterKey === true || (kids.get(i.id) ?? []).some((v) => v.counterKey === true) }))
      .sort((a, b) => Number(a.on) - Number(b.on) || a.item.name.localeCompare(b.item.name))
      .slice(0, 200);
  }, [all, q]);
  const flip = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])));
  const save = async () => {
    try {
      const list = rows.filter((r) => picked.has(r.item.id)).flatMap((r) => [r.item, ...r.versions]);
      await putOnKeys(c.actor, list, categoryId);
      onDone();
    } catch (e) {
      fail(toast)(e);
    }
  };
  return (
    <>
      <IonSearchbar value={q} onIonInput={(e) => setQ(e.detail.value ?? '')} placeholder={t('Search items')} />
      {rows.length === 0 && <p className="fk-hint">{t('No items yet. Use "New item" to make one.')}</p>}
      <div className="fk-picks">
        {rows.map((r) => (
          <button type="button" key={r.item.id} className="fk-pick" onClick={() => flip(r.item.id)}>
            <span className={`fk-cb${picked.has(r.item.id) ? ' on' : ''}`}>{picked.has(r.item.id) ? '✓' : ''}</span>
            {r.item.photo && <img src={r.item.photo} alt="" />}
            <span className="fk-pick-name">
              <b>{r.item.name}</b>
              <small>{r.versions.length ? t('{n} options', { n: r.versions.length }) : rupees(r.item.rate)}</small>
            </span>
            {r.on && <span className="fk-tag">{t('ON KEYS')}</span>}
          </button>
        ))}
      </div>
      <IonButton expand="block" className="fk-sheet-go" disabled={!picked.size} onClick={() => void save()}>
        {tabName ? t('Add {n} to {tab}', { n: picked.size, tab: tabName }) : t('Add {n} to the keys', { n: picked.size })}
      </IonButton>
    </>
  );
}

const UNITS: [string, string][] = [
  ['pcs', 'Piece'],
  ['kg', 'kg'],
  ['litre', 'Litre'],
];

function NewKey({ c, categoryId, onDone }: { c: SaleCtx; categoryId: string | null; onDone: () => void }) {
  const [toast] = useIonToast();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [rate, setRate] = useState('');
  const [photo, setPhoto] = useState<string | undefined>();
  const [versions, setVersions] = useState<{ label: string; rate: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const hasVersions = versions.length > 0;
  const ok = name.trim() !== '' && (hasVersions ? versions.some((v) => v.label.trim() && paise(v.rate) > 0) : paise(rate) > 0);
  const reset = () => {
    setName('');
    setRate('');
    setPhoto(undefined);
    setVersions([]);
  };
  const save = async (again: boolean) => {
    setBusy(true);
    try {
      await newKeyItem(c.actor, { name, unit, rate: paise(rate), photo, versions: versions.map((v) => ({ label: v.label, rate: paise(v.rate) })), categoryId, taxPct: c.settings.defaultTaxPct });
      void toast({ message: t('{name} is on the keys', { name: name.trim() }), duration: 1500, color: 'success' });
      if (again) reset();
      else onDone();
    } catch (e) {
      fail(toast)(e);
    } finally {
      setBusy(false);
    }
  };
  const num = (v: string) => v.replace(/[^\d.]/g, '');
  return (
    <div className="fk-new">
      <ImagePicker label={t('Photo')} value={photo} onChange={setPhoto} photo maxPx={320} />
      <label className="fk-field">
        <span>{t('Name')}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Bread')} />
      </label>
      <div className="fk-field">
        <span>{t('Sold by')}</span>
        <div className="fk-units">
          {UNITS.map(([u, label]) => (
            <button type="button" key={u} className={unit === u ? 'on' : ''} onClick={() => setUnit(u)}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>
      {!hasVersions && (
        <label className="fk-field">
          <span>{unit === 'pcs' ? t('Price ₹') : t('Price ₹ per {unit}', { unit })}</span>
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(num(e.target.value))} />
        </label>
      )}
      {hasVersions && (
        <div className="fk-field">
          <span>{t('Versions (size, brand, pack) and price')}</span>
          {versions.map((v, i) => (
            <div className="fk-ver-row" key={i}>
              <input placeholder={t('e.g. Brown')} value={v.label} onChange={(e) => setVersions((l) => l.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <input inputMode="decimal" placeholder="₹" value={v.rate} onChange={(e) => setVersions((l) => l.map((x, j) => (j === i ? { ...x, rate: num(e.target.value) } : x)))} />
              <button type="button" aria-label={t('Remove')} onClick={() => setVersions((l) => l.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="fk-addver" onClick={() => setVersions((l) => (l.length ? [...l, { label: '', rate: '' }] : [{ label: '', rate }, { label: '', rate: '' }]))}>
        + {t('Add version')}
      </button>
      <div className="fk-new-go">
        <IonButton fill="outline" disabled={!ok || busy} onClick={() => void save(true)}>
          {t('Save & add another')}
        </IonButton>
        <IonButton disabled={!ok || busy} onClick={() => void save(false)}>
          {t('Save')}
        </IonButton>
      </div>
    </div>
  );
}
