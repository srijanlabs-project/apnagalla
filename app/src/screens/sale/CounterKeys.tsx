import { useIonActionSheet, useIonAlert, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { saveCategory, useCategories } from '../../lib/categories';
import { CALC_TAB, KEYS_PER_PAGE, OTHER_TAB, TOP_TAB, amountLine, categoryOfItems, counterTabs, keyId, keyLabel, keysForTab, looseSteps, onKeys, pageCount, parseCalc, reorderIds, swipeTo, versionLabel, type CounterKey } from '../../lib/counterKeys';
import { db, type DocLine, type Item } from '../../lib/db';
import { keysChosen, keysCsv, moveToTab, needsSetup, saveOrder, setKeyName, setPinned, setPrice, takeOffKeys } from '../../lib/keySetup';
import { sharePdf } from '../../lib/pdf';
import { putRecord, settingsOf } from '../../lib/repo';
import { qtyForAmount } from '../../lib/fresh';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { useTopCounts } from '../../lib/quickItems';
import { lineFromItem } from '../docs/LineEditor';
import { AddKeys, KeySetup, StarterSheet } from './KeyEdit';
import SaleTop from './SaleTop';
import type { SaleCtx } from './saleTypes';

/** Whole rupees without ".00" (keys are small). */
const short = (paise: number) => rupees(paise).replace(/\.00$/, '');

/** The open popup over the keys: a product's versions, a loose item's quantity, or a typed amount. */
type Pop = { kind: 'family'; name: string; versions: Item[] } | { kind: 'loose'; item: Item } | { kind: 'amount' } | null;

/**
 * Counter keys (a shop feature): the bill like a receipt at the top, then category tabs and 16 big
 * keys a page. One tap adds an item; a product with versions opens them; the Calculator tab turns
 * typed amounts into lines ("Item 1 ₹33"). Paying is the Cash / UPI / Khata bar of New sale.
 */
export default function CounterKeys({ c, calc, setCalc, flushCalc }: { c: SaleCtx; calc: string; setCalc: (v: string) => void; flushCalc: () => void }) {
  const { bill, totals, items, setEditing, patch, actor, level, custom, settings, perms } = c;
  const [toast] = useIonToast();
  const [sheet] = useIonActionSheet();
  const [ask] = useIonAlert();
  const fail = (e: unknown) => void toast({ message: e instanceof Error ? e.message : t('Something went wrong'), duration: 2500, color: 'danger' });
  // The owner, or staff who may edit items, set up the keys.
  const editable = actor.role === 'owner' || !!perms?.editItems;
  const cats = useCategories(actor.businessId);
  const counts = useTopCounts(actor.businessId);
  const groups = useLiveQuery(
    () =>
      db.items
        .where('businessId')
        .equals(actor.businessId)
        .filter((i) => !!i.hasVariants && !i.deleted)
        .toArray(),
    [actor.businessId],
  );
  const parents = useMemo(() => new Map((groups ?? []).map((g) => [g.id, g])), [groups]);
  // A version on its own key (Top tab): "Amul Milk 500ml", the version first.
  const labelOf = (it: Item) => {
    const p = it.variantOf ? parents.get(it.variantOf) : undefined;
    return it.keyName?.trim() || (p ? `${versionLabel(it, parents)} ${keyLabel(p)}` : it.name);
  };
  const allItems = useMemo(() => (items ?? []) as Item[], [items]);
  const chosen = keysChosen(settings, allItems, groups ?? []);
  // Only the items put on the keys (or every item, until the shop chooses).
  const list = useMemo(() => allItems.filter((it) => onKeys(it, parents, chosen)), [allItems, parents, chosen]);
  const laterKey = `fk.later.${actor.businessId}`;
  const [later, setLater] = useState(() => localStorage.getItem(laterKey) === '1');
  const setup = editable && !later && items !== undefined && groups !== undefined && needsSetup(settings, allItems, groups);
  const [edit, setEdit] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | 'pick' | 'new'>(null);
  const [starter, setStarter] = useState(false);
  const catOf = useMemo(() => categoryOfItems(list, parents, cats), [list, parents, cats]);
  const sold = useMemo(() => counts ?? new Map<string, number>(), [counts]);
  const tabs = useMemo(() => {
    const all = counterTabs(list, cats, catOf, sold, { top: t('Top'), calc: t('Calculator'), other: t('Others'), all: t('All items') }, edit);
    return edit ? all.filter((x) => x.id !== CALC_TAB) : all;
  }, [list, cats, catOf, sold, edit]);
  const [tab, setTab] = useState(TOP_TAB);
  const [pages, setPages] = useState<Record<string, number>>({});
  const [pop, setPop] = useState<Pop>(null);
  const current = tabs.find((x) => x.id === tab) ?? tabs[0]!;
  const keys = useMemo(() => (current.id === CALC_TAB ? [] : keysForTab(current.id, list, parents, catOf, sold)), [current.id, list, parents, catOf, sold]);
  const pageN = pageCount(keys.length);
  const page = Math.min(pages[current.id] ?? 0, pageN - 1);
  const shown = keys.slice(page * KEYS_PER_PAGE, (page + 1) * KEYS_PER_PAGE);
  const goPage = (by: number) => setPages((p) => ({ ...p, [current.id]: Math.max(0, Math.min(pageN - 1, page + by)) }));
  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);
  const tabsRow = useRef<HTMLDivElement>(null);

  const qtyOf = (id: string) => bill.lines.filter((l: DocLine) => l.itemId === id).reduce((a: number, l: DocLine) => a + l.qty, 0);
  const add = (it: Item) => {
    if (looseSteps(it.unit)) return setPop({ kind: 'loose', item: it });
    c.addItem(it, 1);
    setPop(null);
  };
  const addAmountOf = (it: Item, amount: number) => {
    const line = lineFromItem(it, level, custom);
    patch((cur: typeof bill) => ({ lines: [...cur.lines, { ...line, qty: qtyForAmount(amount, line.rate, line.taxPct, line.rateIncludesTax) }] }));
    setPop(null);
  };
  const nextItemName = (lines: DocLine[]) => t('Item {n}', { n: lines.filter((l) => !l.itemId).length + 1 });
  const pickTab = (id: string) => {
    flushCalc();
    setPop(null);
    setMoving(null);
    setTab(id);
  };
  // Swipe left / right on the keys: the next page, then the next category.
  const onSwipe = (dir: 1 | -1) => {
    const to = swipeTo(tabs.map((x) => x.id), current.id, page, pageN, dir);
    if (!to) return;
    if (to.tab === current.id) return goPage(dir);
    pickTab(to.tab);
    setPages((p) => ({ ...p, [to.tab]: to.page }));
  };
  // The open tab stays in sight in the tabs row.
  useEffect(() => {
    tabsRow.current?.querySelector('button.on')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [current.id]);

  // ---- Editing the keys ----
  const tabCategory = current.id === TOP_TAB || current.id === OTHER_TAB || current.id === CALC_TAB ? null : current.id;
  const recordsOf = (k: CounterKey): Item[] => (k.kind === 'item' ? [k.item] : k.kind === 'family' ? [...(parents.get(k.id) ? [parents.get(k.id)!] : []), ...k.versions] : []);
  const mainOf = (k: CounterKey): Item | undefined => (k.kind === 'item' ? k.item : k.kind === 'family' ? parents.get(k.id) : undefined);
  const run = (p: Promise<unknown>) => void p.catch(fail);
  const showAllLater = async () => {
    if (actor.role === 'owner') await putRecord('settings', actor, { ...(await settingsOf(actor.businessId)), keysChosen: false });
    localStorage.setItem(laterKey, '1');
    setLater(true);
  };
  const showAll = async (all: boolean) => {
    await putRecord('settings', actor, { ...(await settingsOf(actor.businessId)), keysChosen: !all });
  };
  const downloadKeys = async () => {
    const csv = keysCsv(list, parents, cats);
    await sharePdf('ApnaGalla-counter-keys.csv', { base64: btoa(unescape(encodeURIComponent(csv))), blob: new Blob([csv], { type: 'text/csv' }) }, t('Counter keys: change prices or add rows, then import it in Items.'));
  };
  const moveHere = (target: CounterKey) => {
    const ids = keys.map(keyId).filter((x): x is string => !!x);
    const from = ids.indexOf(moving!);
    const to = ids.indexOf(keyId(target) ?? '');
    setMoving(null);
    if (from < 0 || to < 0 || from === to) return;
    const byId = new Map<string, Item>([...allItems.map((i) => [i.id, i] as const), ...parents]);
    run(saveOrder(actor, byId, reorderIds(ids, from, to)));
  };
  const askText = (header: string, value: string, done: (v: string) => void, type: 'text' | 'number' = 'text') =>
    void ask({
      header,
      inputs: [{ name: 'v', type, value, attributes: type === 'number' ? { inputmode: 'decimal' } : { maxlength: 24 } }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        { text: t('Save'), handler: (d: { v: string }) => done(String(d.v ?? '')) },
      ],
    });
  const changePrice = (k: CounterKey) => {
    if (k.kind === 'item') return askText(t('Price of {name}', { name: k.item.name }), String(k.item.rate / 100), (v) => void (Number(v) > 0 && run(setPrice(actor, k.item, Number(v) * 100))), 'number');
    if (k.kind !== 'family') return;
    void ask({
      header: t('Prices of {name}', { name: k.name }),
      inputs: k.versions.map((v) => ({ name: v.id, type: 'number' as const, label: versionLabel(v, parents), placeholder: versionLabel(v, parents), value: String(v.rate / 100), attributes: { inputmode: 'decimal' } })),
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Save'),
          handler: (d: Record<string, string>) =>
            run(
              (async () => {
                for (const v of k.versions) if (Number(d[v.id]) > 0 && Math.round(Number(d[v.id]) * 100) !== v.rate) await setPrice(actor, v, Number(d[v.id]) * 100);
              })(),
            ),
        },
      ],
    });
  };
  const moveTab = (k: CounterKey) => {
    const targets = tabs.filter((x) => x.id !== TOP_TAB && x.id !== current.id);
    void sheet({
      header: t('Move to another tab'),
      buttons: [...targets.map((x) => ({ text: x.name, handler: () => run(moveToTab(actor, recordsOf(k), x.id === OTHER_TAB ? null : x.id)) })), { text: t('Cancel'), role: 'cancel' }],
    });
  };
  const keyMenu = (k: CounterKey) => {
    const main = mainOf(k);
    if (!main) return;
    const pinned = !!main.pinned;
    void sheet({
      header: k.kind === 'family' ? k.name : keyLabel(main),
      buttons: [
        { text: k.kind === 'family' ? t('Prices of versions') : t('Change price'), handler: () => changePrice(k) },
        { text: t('Short name on key'), handler: () => askText(t('Short name on key'), main.keyName ?? '', (v) => run(setKeyName(actor, main, v))) },
        ...(current.id !== TOP_TAB ? [{ text: t('Move (tap the new place)'), handler: () => setMoving(keyId(k)) }] : []),
        { text: t('Move to another tab'), handler: () => moveTab(k) },
        { text: pinned ? t('Unpin from Top tab') : t('Pin to Top tab'), handler: () => run(setPinned(actor, [main], !pinned)) },
        { text: t('Take off the keys'), role: 'destructive', handler: () => run(takeOffKeys(actor, recordsOf(k))) },
        { text: t('Cancel'), role: 'cancel' },
      ],
    });
  };
  const newTab = () => askText(t('New tab'), '', (name) => run(saveCategory(actor, cats, { name, parentId: null }).then((cat) => setTab(cat.id))));
  const tapKey = (k: CounterKey) => {
    if (edit) {
      if (k.kind === 'amount') return;
      if (moving) return moveHere(k);
      return keyMenu(k);
    }
    if (k.kind === 'item') add(k.item);
    else if (k.kind === 'family') setPop({ kind: 'family', name: k.name, versions: k.versions });
    else setPop({ kind: 'amount' });
  };
  const hue = { '--fk-h': current.hue } as CSSProperties;

  return (
    <div className={setup ? 'fk fk-setting' : 'fk'}>
      <div className="fk-bill">
        {bill.lines.length === 0 && !calc ? (
          <p className="fk-empty">{t('Tap an item below to start the bill.')}</p>
        ) : (
          bill.lines.map((l: DocLine, i: number) => (
            <div key={l.id} className={`fk-line${l.qty < 0 ? ' fk-return' : ''}`}>
              <button type="button" className="fk-line-main" onClick={() => setEditing({ line: l, isNew: false })}>
                <span>
                  {l.name}
                  {l.qty !== 1 && <small> × {l.qty}</small>}
                </span>
                <b>{rupees(totals.lines[i]?.amount ?? 0)}</b>
              </button>
              {/* − takes one off (whole numbers); the last one, or a weighed amount, goes off the bill. */}
              <button type="button" className="fk-minus" aria-label={t('Remove')} onClick={() => patch((cur: { lines: DocLine[] }) => ({ lines: cur.lines.flatMap((x) => (x.id !== l.id ? [x] : Number.isInteger(x.qty) && Math.abs(x.qty) > 1 ? [{ ...x, qty: x.qty - Math.sign(x.qty) }] : [])) }))}>
                −
              </button>
            </div>
          ))
        )}
        {tab === CALC_TAB && parseCalc(calc) && (
          <div className="fk-line fk-pending">
            <span>{nextItemName(bill.lines)}</span>
            <b>{rupees(parseCalc(calc)!.rate * parseCalc(calc)!.qty)}</b>
          </div>
        )}
      </div>
      <div className="fk-opts">
        <SaleTop c={c} />
      </div>
      <div className="fk-tabs" ref={tabsRow}>
        {tabs.map((x) => (
          <button type="button" key={x.id} className={x.id === current.id ? 'on' : ''} onClick={() => pickTab(x.id)}>
            {x.id === CALC_TAB ? `🧮 ${x.name}` : x.name}
          </button>
        ))}
        {edit && actor.role === 'owner' && (
          <button type="button" className="fk-tab-add" onClick={newTab}>
            + {t('Tab')}
          </button>
        )}
        {editable && !setup && !edit && (
          <button
            type="button"
            className="fk-tab-edit"
            aria-label={t('Edit keys')}
            onClick={() => {
              flushCalc();
              setPop(null);
              setEdit(true);
              if (tab === CALC_TAB) setTab(TOP_TAB);
            }}
          >
            ✎
          </button>
        )}
      </div>
      {edit && (
        <div className="fk-editbar">
          <span>{moving ? t('Tap where it should go') : t('Tap a key to change it')}</span>
          {actor.role === 'owner' && (
            <button type="button" aria-label={t('Download as Excel')} onClick={() => run(downloadKeys())}>
              ⬇ Excel
            </button>
          )}
          {actor.role === 'owner' && (
            <button type="button" onClick={() => run(showAll(chosen))}>
              {chosen ? t('Show all my items') : t('Show only my keys')}
            </button>
          )}
          <button
            type="button"
            className="go"
            onClick={() => {
              setEdit(false);
              setMoving(null);
            }}
          >
            {t('Done')}
          </button>
        </div>
      )}

      {setup ? (
        <KeySetup c={c} onPick={() => setAdding('pick')} onNew={() => setAdding('new')} onStarter={() => setStarter(true)} onLater={() => run(showAllLater())} />
      ) : current.id === CALC_TAB ? (
        <Calculator calc={calc} setCalc={setCalc} next={nextItemName(bill.lines)} onPlus={flushCalc} />
      ) : (
        <>
          <div
            className={`fk-keys${edit ? ' fk-editing' : ''}`}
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
              // A swipe that ends on a key is not a tap on it.
              if (swiped.current) {
                e.stopPropagation();
                swiped.current = false;
              }
            }}
          >
            {shown
              .filter((k) => !edit || k.kind !== 'amount')
              .map((k, i) => (
                <Key key={k.kind === 'item' ? k.item.id : k.kind === 'family' ? k.id : `amount${i}`} k={k} label={labelOf} qtyOf={qtyOf} edit={edit} moving={!!moving && moving === keyId(k)} onOff={() => run(takeOffKeys(actor, recordsOf(k)))} onTap={() => tapKey(k)} />
              ))}
            {edit && (
              <button type="button" className="fk-key fk-addkey" onClick={() => setAdding('pick')}>
                <b>+ {t('Add')}</b>
                <small>{t('items')}</small>
              </button>
            )}
            {Array.from({ length: Math.max(0, KEYS_PER_PAGE - shown.length) }, (_, i) => (
              <span key={`e${i}`} className="fk-key fk-blank" />
            ))}
            {pop && (
              <div className="fk-pop">
                <div className="fk-pop-head">
                  <b>{pop.kind === 'family' ? pop.name : pop.kind === 'loose' ? pop.item.name : t('Amount')}</b>
                  <button type="button" aria-label={t('Close')} onClick={() => setPop(null)}>
                    ✕
                  </button>
                </div>
                {pop.kind === 'family' && (
                  <div className="fk-vers">
                    {pop.versions.map((v) => (
                      <button type="button" key={v.id} className={qtyOf(v.id) ? 'on' : ''} onClick={() => add(v)}>
                        {qtyOf(v.id) > 0 && <span className="fk-q">{qtyOf(v.id)}</span>}
                        {v.photo && <img src={v.photo} alt="" />}
                        <span>
                          <b>{versionLabel(v, parents)}</b>
                          <small>{short(v.rate)}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {pop.kind === 'loose' && <Loose item={pop.item} onQty={(q) => (c.addItem(pop.item, q), setPop(null))} onAmount={(a) => addAmountOf(pop.item, a)} />}
                {pop.kind === 'amount' && (
                  <AmountEntry
                    onAdd={(rate, name) => {
                      patch((cur: typeof bill) => ({ lines: [...cur.lines, amountLine(name || nextItemName(cur.lines), rate)] }));
                      setPop(null);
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
      <AddKeys c={c} open={!!adding} startNew={adding === 'new'} categoryId={tabCategory} tabName={tabCategory ? current.name : null} onClose={() => setAdding(null)} />
      <StarterSheet c={c} open={starter} onClose={() => setStarter(false)} />
    </div>
  );
}

export function Key({ k, label, qtyOf, onTap, edit, moving, onOff, hint }: { k: CounterKey; label: (it: Item) => string; qtyOf: (id: string) => number; onTap: () => void; edit: boolean; moving: boolean; onOff: () => void; hint?: string }) {
  const off = edit && k.kind !== 'amount' && (
    <span
      className="fk-off"
      role="button"
      aria-label={t('Take off the keys')}
      onClick={(e) => {
        e.stopPropagation();
        onOff();
      }}
    >
      ✕
    </span>
  );
  const cls = `fk-key${moving ? ' fk-moving' : ''}`;
  if (k.kind === 'amount')
    return (
      <button type="button" className="fk-key fk-amount" onClick={onTap}>
        <b>₹ {t('Amount')}</b>
        <small>{t('loose')}</small>
      </button>
    );
  if (k.kind === 'family') {
    const q = k.versions.reduce((a, v) => a + qtyOf(v.id), 0);
    // "Atta (2)": the name with how many versions, and the lowest price ("₹25+" when they differ).
    const rates = k.versions.map((v) => v.rate);
    const low = rates.length ? Math.min(...rates) : 0;
    return (
      <button type="button" className={cls} onClick={onTap} aria-label={`${k.name}, ${t('{n} options', { n: k.versions.length })}`}>
        {off}
        {q > 0 && !edit && <span className="fk-q">{q}</span>}
        <b>
          {k.name} ({k.versions.length})
        </b>
        <span className="fk-row">
          <small className="fk-from">{rates.length ? `${short(low)}${rates.some((r) => r !== low) ? '+' : ''}` : ''}</small>
        </span>
      </button>
    );
  }
  const it = k.item;
  const q = qtyOf(it.id);
  const loose = !!looseSteps(it.unit);
  return (
    <button type="button" className={cls} onClick={onTap}>
      {off}
      {q > 0 && !edit && <span className="fk-q">{q}</span>}
      <b>{label(it)}</b>
      <span className="fk-row">
        <small className={loose ? 'fk-loose' : undefined}>
          {short(it.rate)}
          {loose ? `/${it.unit}` : ''}
        </small>
        {hint ? <span className="fk-last">{hint}</span> : it.photo && <img src={it.photo} alt="" />}
      </span>
    </button>
  );
}

/** Loose goods: a quick weight (250 g, ½ kg…) or "₹20 of it". */
export function Loose({ item, onQty, onAmount }: { item: Item; onQty: (q: number) => void; onAmount: (paise: number) => void }) {
  const [amt, setAmt] = useState('');
  const steps = looseSteps(item.unit) ?? [1];
  return (
    <div className="fk-loose-pop">
      <div className="fk-steps">
        {steps.map((s) => (
          <button type="button" key={s} onClick={() => onQty(s)}>
            {s} {item.unit}
            <small>{short(Math.round(item.rate * s))}</small>
          </button>
        ))}
      </div>
      <div className="fk-amt-row">
        <input inputMode="decimal" placeholder={t('Or ₹ amount')} value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ''))} />
        <button type="button" disabled={!(Number(amt) > 0)} onClick={() => onAmount(Math.round(Number(amt) * 100))}>
          {t('Add')}
        </button>
      </div>
    </div>
  );
}

/** ₹ Amount key: something not in the items (loose goods), with an optional name. */
function AmountEntry({ onAdd }: { onAdd: (paise: number, name: string) => void }) {
  const [amt, setAmt] = useState('');
  const [name, setName] = useState('');
  return (
    <div className="fk-loose-pop">
      <div className="fk-amt-row">
        <input autoFocus inputMode="decimal" placeholder="₹" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ''))} />
      </div>
      <div className="fk-amt-row">
        <input placeholder={t('Name (optional)')} value={name} onChange={(e) => setName(e.target.value)} />
        <button type="button" disabled={!(Number(amt) > 0)} onClick={() => onAdd(Math.round(Number(amt) * 100), name.trim())}>
          {t('Add')}
        </button>
      </div>
    </div>
  );
}

/** Calculator tab: each "+" puts the typed amount on the bill as its own line. */
function Calculator({ calc, setCalc, next, onPlus }: { calc: string; setCalc: (v: string) => void; next: string; onPlus: () => void }) {
  const press = (k: string) => {
    if (k === 'C') return setCalc('');
    if (k === '⌫') return setCalc(calc.slice(0, -1));
    if (k === '+') return onPlus();
    if (k === '×') return setCalc(calc && !calc.includes('×') ? `${calc}×` : calc);
    if (k === '.' && (calc.split('×').at(-1) ?? '').includes('.')) return;
    setCalc(`${calc}${k}`.slice(0, 12));
  };
  const p = parseCalc(calc);
  return (
    <div className="fk-calc">
      <div className="fk-calc-show">
        <small>{p ? `${next} · ${rupees(p.rate * p.qty)}` : t('Type an amount, then +')}</small>
        <b>{calc || '0'}</b>
      </div>
      <div className="fk-pad">
        {['7', '8', '9', '⌫', '4', '5', '6', '×', '1', '2', '3', '+', '0', '00', '.', 'C'].map((k) => (
          <button type="button" key={k} className={k === '+' ? 'go' : /[⌫×C]/.test(k) ? 'op' : undefined} onClick={() => press(k)}>
            {k === '+' ? `+ ${t('Add')}` : k}
          </button>
        ))}
      </div>
    </div>
  );
}
