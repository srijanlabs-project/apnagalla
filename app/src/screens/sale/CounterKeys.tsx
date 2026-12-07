import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { useCategories } from '../../lib/categories';
import { CALC_TAB, KEYS_PER_PAGE, TOP_TAB, amountLine, categoryOfItems, counterTabs, keysForTab, looseSteps, pageCount, parseCalc, versionLabel, type CounterKey } from '../../lib/counterKeys';
import { db, type DocLine, type Item } from '../../lib/db';
import { qtyForAmount } from '../../lib/fresh';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { useTopCounts } from '../../lib/quickItems';
import { lineFromItem } from '../docs/LineEditor';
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
  const { bill, totals, items, setEditing, patch, actor, level, custom } = c;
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
  const list = useMemo(() => (items ?? []) as Item[], [items]);
  const catOf = useMemo(() => categoryOfItems(list, parents, cats), [list, parents, cats]);
  const sold = useMemo(() => counts ?? new Map<string, number>(), [counts]);
  const tabs = useMemo(() => counterTabs(list, cats, catOf, sold, { top: t('Top'), calc: t('Calculator'), other: t('Others'), all: t('All items') }), [list, cats, catOf, sold]);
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
    setTab(id);
  };
  const hue = { '--fk-h': current.hue } as CSSProperties;

  return (
    <div className="fk">
      <div className="fk-bill">
        {bill.lines.length === 0 && !calc ? (
          <p className="fk-empty">{t('Tap an item below to start the bill.')}</p>
        ) : (
          bill.lines.map((l: DocLine, i: number) => (
            <button type="button" key={l.id} className={`fk-line${l.qty < 0 ? ' fk-return' : ''}`} onClick={() => setEditing({ line: l, isNew: false })}>
              <span>
                {l.name}
                {l.qty !== 1 && <small> × {l.qty}</small>}
              </span>
              <b>{rupees(totals.lines[i]?.amount ?? 0)}</b>
            </button>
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
      <div className="fk-tabs">
        {tabs.map((x) => (
          <button type="button" key={x.id} className={x.id === current.id ? 'on' : ''} onClick={() => pickTab(x.id)}>
            {x.id === CALC_TAB ? `🧮 ${x.name}` : x.name}
          </button>
        ))}
      </div>

      {current.id === CALC_TAB ? (
        <Calculator calc={calc} setCalc={setCalc} next={nextItemName(bill.lines)} onPlus={flushCalc} />
      ) : (
        <>
          <div
            className="fk-keys"
            style={hue}
            onPointerDown={(e) => (swipe.current = e.clientX)}
            onPointerUp={(e) => {
              if (swipe.current != null && !pop && Math.abs(e.clientX - swipe.current) > 50) goPage(e.clientX < swipe.current ? 1 : -1);
              swipe.current = null;
            }}
          >
            {shown.map((k, i) => (
              <Key key={k.kind === 'item' ? k.item.id : k.kind === 'family' ? k.id : `amount${i}`} k={k} qtyOf={qtyOf} onTap={() => (k.kind === 'item' ? add(k.item) : k.kind === 'family' ? setPop({ kind: 'family', name: k.name, versions: k.versions }) : setPop({ kind: 'amount' }))} />
            ))}
            {Array.from({ length: KEYS_PER_PAGE - shown.length }, (_, i) => (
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
    </div>
  );
}

function Key({ k, qtyOf, onTap }: { k: CounterKey; qtyOf: (id: string) => number; onTap: () => void }) {
  if (k.kind === 'amount')
    return (
      <button type="button" className="fk-key fk-amount" onClick={onTap}>
        <b>₹ {t('Amount')}</b>
        <small>{t('loose')}</small>
      </button>
    );
  if (k.kind === 'family') {
    const q = k.versions.reduce((a, v) => a + qtyOf(v.id), 0);
    return (
      <button type="button" className="fk-key" onClick={onTap}>
        {q > 0 && <span className="fk-q">{q}</span>}
        <b>{k.name}</b>
        <span className="fk-row">
          <small className="fk-opt">{t('{n} options', { n: k.versions.length })}</small>
          <span className="fk-more">▾</span>
        </span>
      </button>
    );
  }
  const it = k.item;
  const q = qtyOf(it.id);
  const loose = !!looseSteps(it.unit);
  return (
    <button type="button" className="fk-key" onClick={onTap}>
      {q > 0 && <span className="fk-q">{q}</span>}
      <b>{it.name}</b>
      <span className="fk-row">
        <small className={loose ? 'fk-loose' : undefined}>
          {short(it.rate)}
          {loose ? `/${it.unit}` : ''}
        </small>
        {it.photo && <img src={it.photo} alt="" />}
      </span>
    </button>
  );
}

/** Loose goods: a quick weight (250 g, ½ kg…) or "₹20 of it". */
function Loose({ item, onQty, onAmount }: { item: Item; onQty: (q: number) => void; onAmount: (paise: number) => void }) {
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
