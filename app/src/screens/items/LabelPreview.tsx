import { IonButton, IonSegment, IonSegmentButton, IonLabel } from '@ionic/react';
import { useEffect, useMemo, useState } from 'react';
import type { Item } from '../../lib/db';
import { t } from '../../lib/i18n';
import { code128, labelPrice, labelsCanvas, LABELS_PER_SHEET, SAMPLE_SHOP_CODE, type LabelOptions } from '../../lib/labels';
import { canPrint, loadPrinter } from '../../lib/printer';
import { PAPER_DOTS, type PaperWidth } from '../../lib/receipt/escpos';

/** Code 128 bars as one SVG path, `height` tall, stretched to the box width. */
function Bars({ code, height }: { code: string; height: number }) {
  const modules = code128(code);
  const { total, d } = modules.reduce(
    (a, m, i) => ({ total: a.total + m, d: i % 2 === 0 ? `${a.d}M${a.total} 0h${m}v${height}h${-m}z` : a.d }),
    { total: 0, d: '' },
  );
  return (
    <svg viewBox={`0 0 ${total} ${height}`} preserveAspectRatio="none" className="label-bars" role="img" aria-label={t('Barcode {code}', { code })}>
      <path d={d} fill="#000" />
    </svg>
  );
}

/**
 * One label exactly as it will come out: the A4 sticker (3 × 8 sheet) or the receipt-printer label,
 * redrawn as the price / MRP switches change. Items still without a barcode show a sample shop code.
 */
export default function LabelPreview({ items, total, o }: { items: Item[]; total: number; o: LabelOptions }) {
  const native = canPrint();
  const [mode, setMode] = useState<'a4' | 'printer'>('a4');
  const [paper, setPaper] = useState<PaperWidth | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (native) void loadPrinter().then((p) => setPaper(p?.paper ?? null));
  }, [native]);

  const item = items.length ? items[Math.min(n, items.length - 1)]! : null;
  const code = item?.barcode || SAMPLE_SHOP_CODE;
  const price = item ? labelPrice(item, o) : '';
  const receipt = useMemo(() => {
    if (mode !== 'printer' || !item) return null;
    const p = paper ?? 58;
    return { url: labelsCanvas([{ item: { ...item, barcode: code }, copies: 1 }], o, PAPER_DOTS[p]).toDataURL('image/png'), mm: p };
  }, [mode, item, code, o, paper]);

  if (!item) return <p className="section-note label-empty">{t('Tick items below to see how their label will look.')}</p>;
  return (
    <div className="label-preview">
      {native && (
        <IonSegment value={mode} onIonChange={(e) => setMode(e.detail.value as 'a4' | 'printer')}>
          <IonSegmentButton value="a4">
            <IonLabel>{t('A4 sheet')}</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="printer">
            <IonLabel>{t('Receipt printer')}</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      )}
      <div className="label-stage">
        {mode === 'a4' ? (
          <div className="label-a4" aria-label={t('Label preview')}>
            <small>{o.shop}</small>
            <b className="name">{item.name}</b>
            {price && <b className="price">{price}</b>}
            <Bars code={code} height={26} />
            <span className="code">{code}</span>
          </div>
        ) : (
          receipt && <img className="label-receipt" style={{ width: receipt.mm === 80 ? 300 : 218 }} src={receipt.url} alt={t('Label preview')} />
        )}
      </div>
      <p className="section-note">
        {!item.barcode && t('No barcode yet: a shop code like this is made when you print.') + ' '}
        {mode === 'a4'
          ? t('{count} labels on {sheets} A4 sheets (24 a sheet).', { count: total, sheets: Math.max(1, Math.ceil(total / LABELS_PER_SHEET)) })
          : paper
            ? t('{count} labels on {mm} mm paper.', { count: total, mm: paper })
            : t('No printer set up yet: shown on 58 mm paper. Set one up in More → Printer.')}
      </p>
      {items.length > 1 && (
        <IonButton size="small" fill="clear" onClick={() => setN((x) => (x + 1) % items.length)}>
          {t('Next item ({n} of {count})', { n: Math.min(n, items.length - 1) + 1, count: items.length })}
        </IonButton>
      )}
    </div>
  );
}
