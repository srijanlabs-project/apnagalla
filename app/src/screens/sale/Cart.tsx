import { IonButton, IonIcon, useIonAlert } from '@ionic/react';
import { addOutline, removeOutline } from 'ionicons/icons';
import { isAreaLine, lineSize, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import type { SaleCtx } from './saleTypes';

/** True on a computer-wide screen (two-pane counter billing). */
export function useWide(): boolean {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

/** Big tap tiles of the quick items (wide screens). */
export function QuickGrid({ c }: { c: SaleCtx }) {
  return (
    <div className="sale-quick sale-quick-grid">
      {c.quick.map((it) => (
        <IonButton key={it.id} fill="outline" onClick={() => c.addItem(it)}>
          {it.name}
        </IonButton>
      ))}
    </div>
  );
}

/** "Quick add" chips of the shop's most-sold items. */
function QuickRow({ c, items }: { c: SaleCtx; items: SaleCtx['quick'] }) {
  if (!items.length) return null;
  return (
    <div className="sale-quick sale-quick-row">
      <span className="quick-label">{t('Quick add')}</span>
      {items.map((it) => (
        <IonButton key={it.id} size="small" className="quick-chip" onClick={() => c.addItem(it)}>
          + {it.name}
        </IonButton>
      ))}
    </div>
  );
}

/** "Green apple" → "GA" (the letters in the line's tile). */
const letters = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();

/** The bill so far (or quick items when it is empty). */
export default function Cart({ c, noQuick }: { c: SaleCtx; noQuick?: boolean }) {
  const { bill, setEditing, totals, step, patch } = c;
  const quick = noQuick ? [] : c.quick;
  const [alert] = useIonAlert();
  const count = bill.lines.reduce((a, l) => a + (isAreaLine(l) ? (l.dims?.pieces ?? 1) : l.qty), 0);
  const clear = () =>
    void alert({
      header: t('Clear the bill?'),
      buttons: [
        { text: t('Keep'), role: 'cancel' },
        { text: t('Clear'), role: 'destructive', handler: () => patch({ lines: [] }) },
      ],
    });
  return (
    <>
      {bill.lines.length === 0 ? (
            <>
              <QuickRow c={c} items={quick} />
              <div className="sale-empty">
                <p>{t('Search an item above to start the bill.')}</p>
              </div>
            </>
          ) : (
            <>
            <QuickRow c={c} items={quick} />
            <div className="cart-head">
              <h3>
                {t('Cart')} · {count === 1 ? t('1 item') : t('{count} items', { count })}
              </h3>
              <button type="button" onClick={clear}>
                {t('Clear')}
              </button>
            </div>
            <div className="cart">
              {bill.lines.map((l, i) => (
                <div key={l.id} className="cart-line">
                  <div className="cart-line-top" onClick={() => setEditing({ line: l, isNew: false })}>
                    <span className="cart-tile">{letters(l.name)}</span>
                    <span className="cart-name">
                      <b>{l.name}</b>
                      <small>
                        {isAreaLine(l) ? lineSize(l) : `${rupees(l.rate)} / ${l.unit}`}
                        {(bill.taxMode ?? 'gst') !== 'none' && !l.rateIncludesTax && l.taxPct > 0 ? ` ${t('+ {pct}% GST', { pct: l.taxPct })}` : ''}
                      </small>
                    </span>
                    <strong>{rupees(totals.lines[i]?.amount ?? 0)}</strong>
                  </div>
                  <div className="cart-line-bottom">
                    {isAreaLine(l) ? (
                      <IonButton fill="outline" size="small" onClick={() => setEditing({ line: l, isNew: false })}>
                        {t('Size')}
                      </IonButton>
                    ) : (
                      <div className="qty-stepper">
                        <button type="button" onClick={() => step(l.id, -1)} aria-label={t('One less')}>
                          <IonIcon icon={removeOutline} />
                        </button>
                        <button type="button" className="qty-value" onClick={() => setEditing({ line: l, isNew: false })}>
                          {l.qty} {l.unit}
                        </button>
                        <button type="button" onClick={() => step(l.id, 1)} aria-label={t('One more')}>
                          <IonIcon icon={addOutline} />
                        </button>
                      </div>
                    )}
                    <button type="button" className="cart-edit" onClick={() => setEditing({ line: l, isNew: false })}>
                      {t('Edit price')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
            </>
          )}
    </>
  );
}
