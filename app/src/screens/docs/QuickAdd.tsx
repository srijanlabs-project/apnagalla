import { IonContent, IonModal, useIonAlert, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useBusiness } from '../../lib/business';
import { useCategories } from '../../lib/categories';
import { CALC_TAB, KEYS_PER_PAGE, TOP_KEYS, TOP_TAB, categoryOfItems, counterTabs, keyLabel, keysForTab, looseSteps, onKeys, pageCount, swipeTo, versionLabel, type CounterKey } from '../../lib/counterKeys';
import { db, type DocLine, type Item, type PriceLevel } from '../../lib/db';
import { qtyForAmount } from '../../lib/fresh';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { keysChosen } from '../../lib/keySetup';
import { sellable, type CustomPrices } from '../../lib/pricing';
import { addWithQty, copyLines, customerUsual, needsForm } from '../../lib/quickAdd';
import { useTopCounts } from '../../lib/quickItems';
import { extraOn } from '../../lib/shopExtras';
import { Key, Loose } from '../sale/CounterKeys';
import { lineFromItem } from './LineEditor';

const USUAL_TAB = 'usual';
const QTYS = [6, 12, 24];
const short = (paise: number) => rupees(paise).replace(/\.00$/, '');

type Pop = { kind: 'family'; name: string; versions: Item[] } | { kind: 'loose'; item: Item } | null;

interface Props {
  /** Desktop: a panel beside the document instead of a sheet. */
  panel?: boolean;
  open: boolean;
  onClose: () => void;
  lines: DocLine[];
  setLines: (fn: (cur: DocLine[]) => DocLine[]) => void;
  total: number;
  level: PriceLevel;
  custom?: CustomPrices;
  customerId?: string | null;
  customerName?: string;
  docId: string;
  today: string;
  /** Items that need a size or serial numbers open the line form. */
  onForm: (line: DocLine) => void;
}

/**
 * Quick add: the counter keys over an invoice / estimate / order / challan. Each tap adds a line
 * (or adds to the same line), with the quantity chosen first; the sheet stays open until Done.
 */
export default function QuickAdd(p: Props) {
  if (p.panel) return p.open ? <div className="qa qa-panel">{<QuickBody {...p} />}</div> : null;
  return (
    <IonModal isOpen={p.open} onDidDismiss={p.onClose} initialBreakpoint={0.9} breakpoints={[0, 0.9, 1]} className="qa-modal">
      <IonContent className="qa">{p.open && <QuickBody {...p} />}</IonContent>
    </IonModal>
  );
}

function QuickBody({ panel, onClose, lines, setLines, total, level, custom, customerId, customerName, docId, today, onForm }: Props) {
  const { actor, settings } = useBusiness();
  const [toast, dismissToast] = useIonToast();
  const [ask] = useIonAlert();
  const items = useLiveQuery(() => db.items.where('businessId').equals(actor.businessId).filter(sellable).toArray(), [actor.businessId]);
  const groups = useLiveQuery(() => db.items.where('businessId').equals(actor.businessId).filter((i) => !!i.hasVariants && !i.deleted).toArray(), [actor.businessId]);
  const usual = useLiveQuery(async () => (customerId ? customerUsual(actor.businessId, customerId, today, docId) : null), [actor.businessId, customerId, docId, today]);
  const cats = useCategories(actor.businessId);
  const counts = useTopCounts(actor.businessId);
  const parents = useMemo(() => new Map((groups ?? []).map((g) => [g.id, g])), [groups]);
  const allItems = useMemo(() => items ?? [], [items]);
  // The shop's counter keys when it set them up; otherwise all its items.
  const keysOn = extraOn(settings, 'counterKeys');
  const chosen = keysOn && keysChosen(settings, allItems, groups ?? []);
  const list = useMemo(() => allItems.filter((it) => onKeys(it, parents, chosen)), [allItems, parents, chosen]);
  const catOf = useMemo(() => categoryOfItems(list, parents, cats), [list, parents, cats]);
  const sold = useMemo(() => counts ?? new Map<string, number>(), [counts]);
  const hasUsual = !!usual && usual.counts.size > 0;
  const tabs = useMemo(() => {
    const base = counterTabs(list, cats, catOf, sold, { top: t('Top'), calc: '', other: t('Others'), all: t('All items') }).filter((x) => x.id !== CALC_TAB);
    const who = (customerName ?? '').trim().split(/\s+/)[0] || t('Customer');
    return hasUsual ? [{ id: USUAL_TAB, name: `★ ${t('{name} buys', { name: who })}`, hue: 150 }, ...base] : base;
  }, [list, cats, catOf, sold, hasUsual, customerName]);
  const [tab, setTab] = useState<string | null>(null);
  const current = tabs.find((x) => x.id === (tab ?? (hasUsual ? USUAL_TAB : TOP_TAB))) ?? tabs[0]!;
  const keys = useMemo<CounterKey[]>(() => {
    if (current.id === USUAL_TAB && usual) {
      const byId = new Map(allItems.map((i) => [i.id, i]));
      return [...usual.counts.entries()]
        .filter(([id]) => byId.has(id))
        .sort((a, b) => b[1] - a[1])
        .slice(0, TOP_KEYS + 1)
        .map(([id]) => ({ kind: 'item' as const, item: byId.get(id)! }));
    }
    return keysForTab(current.id, list, parents, catOf, sold).filter((k) => k.kind !== 'amount');
  }, [current.id, usual, allItems, list, parents, catOf, sold]);
  const [pages, setPages] = useState<Record<string, number>>({});
  const pageN = pageCount(keys.length);
  const page = Math.min(pages[current.id] ?? 0, pageN - 1);
  const shown = keys.slice(page * KEYS_PER_PAGE, (page + 1) * KEYS_PER_PAGE);
  const goPage = (by: number) => setPages((x) => ({ ...x, [current.id]: Math.max(0, Math.min(pageN - 1, page + by)) }));
  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);
  const tabsRow = useRef<HTMLDivElement>(null);
  // Swipe left / right on the keys: the next page, then the next category.
  const onSwipe = (dir: 1 | -1) => {
    const to = swipeTo(tabs.map((x) => x.id), current.id, page, pageN, dir);
    if (!to) return;
    if (to.tab === current.id) return goPage(dir);
    setPop(null);
    setTab(to.tab);
    setPages((x) => ({ ...x, [to.tab]: to.page }));
  };
  useEffect(() => {
    tabsRow.current?.querySelector('button.on')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [current.id]);
  const [qty, setQty] = useState(1);
  const [pop, setPop] = useState<Pop>(null);

  const qtyOf = (id: string) => lines.filter((l) => l.itemId === id).reduce((a, l) => a + l.qty, 0);
  const labelOf = (it: Item) => {
    const par = it.variantOf ? parents.get(it.variantOf) : undefined;
    return it.keyName?.trim() || (par ? `${versionLabel(it, parents)} ${keyLabel(par)}` : it.name);
  };
  const note = (message: string, before: DocLine[]) => {
    void dismissToast().then(() =>
      toast({ message, duration: 2200, position: 'bottom', cssClass: 'qa-toast', buttons: [{ text: t('Undo'), handler: () => setLines(() => before) }] }),
    );
  };
  const addLines = (adds: { it: Item; q: number; line?: DocLine }[]) => {
    const before = lines;
    setLines((cur) => adds.reduce((acc, a) => addWithQty(acc, a.line ?? lineFromItem(a.it, level, custom), a.q), cur));
    setQty(1);
    setPop(null);
    note(adds.length === 1 ? t('{name} × {qty} added', { name: adds[0]!.it.name, qty: adds[0]!.q }) : t('{n} lines added', { n: adds.length }), before);
  };
  const tapItem = (it: Item) => {
    if (needsForm(it)) {
      onForm({ ...lineFromItem(it, level, custom), ...(it.pricing && it.pricing !== 'unit' ? {} : { qty }) });
      setQty(1);
      return;
    }
    if (looseSteps(it.unit) && qty === 1) return setPop({ kind: 'loose', item: it });
    addLines([{ it, q: qty }]);
  };
  const tapKey = (k: CounterKey) => {
    if (k.kind === 'item') tapItem(k.item);
    else if (k.kind === 'family') setPop({ kind: 'family', name: k.name, versions: k.versions });
  };
  const typeQty = () =>
    void ask({
      header: t('Quantity'),
      inputs: [{ name: 'q', type: 'number', value: qty > 1 ? String(qty) : '', attributes: { inputmode: 'decimal', min: 0 } }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        { text: t('OK'), handler: (d: { q: string }) => setQty(Number(d.q) > 0 ? Math.round(Number(d.q) * 1000) / 1000 : 1) },
      ],
    });
  const copyLast = async () => {
    if (!usual?.last) return;
    const before = lines;
    const next = await copyLines(lines, usual.last.lines, level, custom);
    setLines(() => next);
    note(t('{n} lines copied from {number}', { n: usual.last.lines.length, number: usual.last.number }), before);
  };
  const hue = { '--fk-h': current.hue } as CSSProperties;

  return (
    <>
      <div className="qa-strip">
        <span className="qa-sum">
          <b>{lines.length === 1 ? t('1 item') : t('{n} items', { n: lines.length })}</b> · {rupees(total)}
        </span>
        <button
          type="button"
          className="qa-done"
          onClick={() => {
            void dismissToast();
            onClose();
          }}
        >
          {panel ? t('Hide keys') : t('Done')}
        </button>
      </div>
      <div className="qa-qty">
        <span>{t('Qty')}</span>
        <button type="button" className={`qa-q${qty !== 1 ? ' set' : ''}`} onClick={() => setQty(1)}>
          {qty !== 1 ? `× ${qty}` : '1'}
        </button>
        {QTYS.map((n) => (
          <button type="button" key={n} className={qty === n ? 'on' : ''} onClick={() => setQty(qty === n ? 1 : n)}>
            {n}
          </button>
        ))}
        <button type="button" aria-label={t('Type a quantity')} onClick={typeQty}>
          ⌨
        </button>
      </div>
      <div className="fk-tabs" ref={tabsRow}>
        {tabs.map((x) => (
          <button
            type="button"
            key={x.id}
            className={x.id === current.id ? 'on' : ''}
            onClick={() => {
              setPop(null);
              setTab(x.id);
            }}
          >
            {x.name}
          </button>
        ))}
      </div>
      {items !== undefined && list.length === 0 ? (
        <p className="qa-empty">{t('No items yet. Add items in Items, or use "Add item" for a one-off line.')}</p>
      ) : (
        <>
          <div
            className="fk-keys"
            style={hue}
            onPointerDown={(e) => {
              swipe.current = e.clientX;
              swiped.current = false;
            }}
            onPointerUp={(e) => {
              if (swipe.current != null && !pop && Math.abs(e.clientX - swipe.current) > 50) {
                swiped.current = true;
                onSwipe(e.clientX < swipe.current ? 1 : -1);
              }
              swipe.current = null;
            }}
            onClickCapture={(e) => {
              if (swiped.current) {
                e.stopPropagation();
                swiped.current = false;
              }
            }}
          >
            {shown.map((k) => (
              <Key
                key={k.kind === 'item' ? k.item.id : k.kind === 'family' ? k.id : 'amount'}
                k={k}
                label={labelOf}
                qtyOf={qtyOf}
                edit={false}
                moving={false}
                onOff={() => undefined}
                hint={current.id === USUAL_TAB && k.kind === 'item' && !qtyOf(k.item.id) && usual?.lastQty.get(k.item.id) ? t('last {qty}', { qty: usual.lastQty.get(k.item.id)! }) : undefined}
                onTap={() => tapKey(k)}
              />
            ))}
            {Array.from({ length: Math.max(0, KEYS_PER_PAGE - shown.length) }, (_, i) => (
              <span key={`e${i}`} className="fk-key fk-blank" />
            ))}
            {pop && (
              <div className="fk-pop">
                <div className="fk-pop-head">
                  <b>{pop.kind === 'family' ? pop.name : pop.item.name}</b>
                  <button type="button" aria-label={t('Close')} onClick={() => setPop(null)}>
                    ✕
                  </button>
                </div>
                {pop.kind === 'family' && <Versions versions={pop.versions} label={(v) => versionLabel(v, parents)} rateOf={(v) => lineFromItem(v, level, custom).rate} onAdd={(adds) => addLines(adds)} />}
                {pop.kind === 'loose' && (
                  <Loose
                    item={pop.item}
                    onQty={(q) => addLines([{ it: pop.item, q }])}
                    onAmount={(a) => {
                      const line = lineFromItem(pop.item, level, custom);
                      addLines([{ it: pop.item, q: qtyForAmount(a, line.rate, line.taxPct, line.rateIncludesTax), line }]);
                    }}
                  />
                )}
              </div>
            )}
          </div>
          <div className="fk-pager">
            {pageN > 1 && (
              <>
                <button type="button" disabled={page === 0} onClick={() => goPage(-1)} aria-label={t('Previous')}>
                  ‹
                </button>
                {Array.from({ length: pageN }, (_, i) => (
                  <i key={i} className={i === page ? 'on' : ''} />
                ))}
                <button type="button" disabled={page === pageN - 1} onClick={() => goPage(1)} aria-label={t('Next')}>
                  ›
                </button>
              </>
            )}
          </div>
        </>
      )}
      {current.id === USUAL_TAB && usual?.last && (
        <button type="button" className="qa-same" onClick={() => void copyLast()}>
          <span className="ic">↻</span>
          <span>
            <b>{t('Same as last invoice')}</b>
            <small>
              {usual.last.number} · {usual.last.lines.length === 1 ? t('1 item') : t('{n} items', { n: usual.last.lines.length })}
            </small>
          </span>
          <span className="go">{t('Copy all')}</span>
        </button>
      )}
    </>
  );
}

/** A product's versions with a quantity each: "₹10 × 20 and ₹20 × 10" in one go. */
function Versions({ versions, label, rateOf, onAdd }: { versions: Item[]; label: (v: Item) => string; rateOf: (v: Item) => number; onAdd: (adds: { it: Item; q: number }[]) => void }) {
  const [n, setN] = useState<Record<string, number>>({});
  const step = (id: string, by: number) => setN((m) => ({ ...m, [id]: Math.max(0, (m[id] ?? 0) + by) }));
  const adds = versions.filter((v) => (n[v.id] ?? 0) > 0).map((v) => ({ it: v, q: n[v.id]! }));
  const sum = adds.reduce((a, x) => a + rateOf(x.it) * x.q, 0);
  const row = (v: Item): ReactNode => (
    <div className="qa-vr" key={v.id}>
      {v.photo && <img src={v.photo} alt="" />}
      <span>{label(v)}</span>
      <small>{short(rateOf(v))}</small>
      <span className="qa-st">
        <button type="button" aria-label="−" onClick={() => step(v.id, -1)}>
          −
        </button>
        <input inputMode="numeric" value={n[v.id] ?? 0} onChange={(e) => setN((m) => ({ ...m, [v.id]: Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) }))} />
        <button type="button" aria-label="+" onClick={() => step(v.id, 1)}>
          +
        </button>
      </span>
    </div>
  );
  return (
    <div className="qa-vers">
      {versions.map(row)}
      <button type="button" className="qa-vgo" disabled={!adds.length} onClick={() => onAdd(adds)}>
        {adds.length ? t('Add {n} lines · {amount}', { n: adds.length, amount: short(sum) }) : t('Choose how many')}
      </button>
    </div>
  );
}
