import { IonButton, IonChip, IonFab, IonIcon, IonItem, IonLabel, IonList, IonSearchbar, useIonActionSheet, useIonRouter } from '@ionic/react';
import BarcodeScanner from '../../components/BarcodeScanner';
import { useLiveQuery } from 'dexie-react-hooks';
import { add, alertCircleOutline, barcodeOutline, chevronBackOutline, cubeOutline, chevronDownOutline } from 'ionicons/icons';
import { useEffect, useMemo, useState } from 'react';
import EmptyState from '../../components/EmptyState';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import { priceListTable } from '../../lib/catalogShare';
import { shareTable } from '../../lib/exportTable';
import { levelLabel, repairVariantGroups } from '../../lib/pricing';
import { db } from '../../lib/db';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { flattenCategories, useCategories, withDescendants } from '../../lib/categories';
import { isLow, qtyText, stockLevels, tracksStock } from '../../lib/stock';

import { useDesktop } from '../../lib/desktop';

export default function ItemsScreen() {
  const desk = useDesktop();
  const router = useIonRouter();
  const { actor, isOwner, profile } = useBusiness();
  // Items whose sizes / colours went missing from the list (an older bug) are put back.
  useEffect(() => {
    if (isOwner) void repairVariantGroups(actor).catch(() => undefined);
  }, [actor, isOwner]);
  const [sheet] = useIonActionSheet();
  const sharePriceList = () =>
    void sheet({
      header: t('Share price list'),
      buttons: [
        ...(['retail', 'wholesale', 'special'] as const).flatMap((level) =>
          (['pdf', 'excel'] as const).map((as) => ({
            text: `${levelLabel(level)} · ${as === 'pdf' ? 'PDF' : 'Excel'}`,
            handler: () => void priceListTable(actor.businessId, { level, storeName: profile.name }).then((tbl) => shareTable(actor.businessId, tbl, as)),
          })),
        ),
        { text: t('Cancel'), role: 'cancel' },
      ],
    });
  const [q, setQ] = useState('');
  const [catId, setCatId] = useState<string | null>(null);
  const cats = useCategories(actor.businessId);
  const paths = useMemo(() => new Map(flattenCategories(cats).map((n) => [n.cat.id, n.path])), [cats]);
  const current = cats.find((c) => c.id === catId);
  const children = cats.filter((c) => (c.parentId ?? null) === (catId ?? null)).sort((a, b) => a.name.localeCompare(b.name));
  const items = useLiveQuery(
    () =>
      db.items
        .where('[businessId+name]')
        .between([actor.businessId, ''], [actor.businessId, '￿'])
        .filter((i) => !i.deleted)
        .toArray(),
    [actor.businessId],
  );
  const stock = useLiveQuery(() => stockLevels(actor.businessId), [actor.businessId]);
  const hasSerials = (items ?? []).some((i) => i.trackSerial);
  const lowCount = useMemo(() => (items ?? []).filter((i) => isLow(i, stock?.get(i.id) ?? 0)).length, [items, stock]);
  const [negOnly, setNegOnly] = useState(false);
  const [scanning, setScanning] = useState(false);
  const negCount = useMemo(() => (items ?? []).filter((i) => tracksStock(i) && (stock?.get(i.id) ?? 0) < 0).length, [items, stock]);
  // Less-used item pages in one sheet, so the row above the list never runs off the screen.
  const openTools = () =>
    void sheet({
      header: t('Tools'),
      buttons: [
        { text: t('Labels'), handler: () => router.push('/tabs/items/labels') },
        ...(hasSerials ? [{ text: t('Find serial / IMEI'), handler: () => router.push('/tabs/items/serials') }] : []),
        ...(isOwner
          ? [
              { text: t('Categories'), handler: () => router.push('/tabs/items/categories') },
              { text: t('Import from Excel'), handler: () => router.push('/tabs/items/import') },
              { text: t('Change prices'), handler: () => router.push('/tabs/items/bulk-price') },
              { text: t('Price list'), handler: () => sharePriceList() },
              { text: t('Offers'), handler: () => router.push('/tabs/items/offers') },
              { text: t('Today’s rates'), handler: () => router.push('/tabs/items/rates') },
              { text: t('Wastage'), handler: () => router.push('/tabs/items/wastage') },
              { text: t('Recipes'), handler: () => router.push('/tabs/items/recipes') },
            ]
          : []),
        { text: t('Cancel'), role: 'cancel' },
      ],
    });
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const inCat = catId ? withDescendants(catId, cats) : null;
    // Variants show under their group, unless searched for.
    return (items ?? []).filter(
      (i) =>
        (!negOnly || (tracksStock(i) && (stock?.get(i.id) ?? 0) < 0)) &&
        (!inCat || (i.categoryId && inCat.has(i.categoryId))) &&
        (s ? i.name.toLowerCase().includes(s) || i.code?.toLowerCase() === s || i.barcode === s : !i.variantOf),
    );
  }, [items, q, catId, cats, negOnly, stock]);

  const letters = (name: string) =>
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] ?? '')
      .join('')
      .toUpperCase();
  const firstNeg = (items ?? []).find((i) => tracksStock(i) && (stock?.get(i.id) ?? 0) < 0);

  return (
    <PageShell
      title={t('Items')}
      padded={false}
      big
      headerEnd={
        <IonButton fill="outline" className="head-btn" onClick={openTools}>
          {t('Tools')} <IonIcon icon={chevronDownOutline} slot="end" />
        </IonButton>
      }
      below={
        <>
          <div className="head-search-row">
            <IonSearchbar className="head-search" value={q} onIonInput={(e) => setQ(String(e.detail.value ?? ''))} placeholder={t('Search name, code or barcode')} />
            <IonButton fill="outline" className="head-btn head-square" onClick={() => setScanning(true)} aria-label={t('Scan barcode')}>
              <IonIcon icon={barcodeOutline} slot="icon-only" color="primary" />
            </IonButton>
          </div>
          {/* One row of filters: category, then the problems (negative, low) as filters too. */}
          <div className="filter-chips pill-chips item-filters">
            <IonChip className={!catId && !negOnly ? 'on' : undefined} onClick={() => (setCatId(null), setNegOnly(false))}>
              {t('All')} <span className="chip-count">{(items ?? []).filter((i) => !i.variantOf).length}</span>
            </IonChip>
            {current && (
              <IonChip className="on" onClick={() => setCatId(current.parentId ?? null)}>
                <IonIcon icon={chevronBackOutline} />
                <IonLabel>{paths.get(current.id)}</IonLabel>
              </IonChip>
            )}
            {children.map((c) => (
              <IonChip key={c.id} onClick={() => setCatId(c.id)}>
                {c.name}
              </IonChip>
            ))}
            {(negCount > 0 || negOnly) && (
              <IonChip className={negOnly ? 'on danger' : 'danger'} onClick={() => setNegOnly(!negOnly)}>
                {t('Negative stock')} <span className="chip-count">{negCount}</span>
              </IonChip>
            )}
            {lowCount > 0 && (
              <IonChip className="warn" onClick={() => router.push('/tabs/items/low-stock')}>
                {t('Low on stock')} <span className="chip-count">{lowCount}</span>
              </IonChip>
            )}
          </div>
        </>
      }
    >
      {negCount > 0 && firstNeg && (
        <div className="alert-card">
          <IonIcon icon={alertCircleOutline} />
          <span>
            <b>{negCount === 1 ? t('1 item below zero.') : t('{n} items below zero.', { n: negCount })}</b> {t('Sold more than you recorded in stock.')}
          </span>
          <IonButton color="danger" onClick={() => (negCount === 1 ? router.push(`/tabs/items/${firstNeg.id}/stock`) : setNegOnly(true))}>
            {t('Fix stock')}
          </IonButton>
        </div>
      )}
      {items && items.length === 0 ? (
        <EmptyState icon={cubeOutline} title={t('No items yet')} text={t('Save your products and services with their price and tax, then pick them while billing.')} />
      ) : (
        <>
          <div className="list-head">
            <h3>
              {negOnly ? t('Negative stock') : current ? current.name : t('All items')} · {filtered.length}
            </h3>
          </div>
          {desk ? (
            <div className="desk-table-wrap">
              <table className="dh-table desk-table">
                <thead>
                  <tr>
                    <th>{t('Item')}</th>
                    <th>{t('Code')}</th>
                    <th>{t('Category')}</th>
                    <th className="r">{t('Price')}</th>
                    <th className="r">{t('Tax')}</th>
                    <th className="r">{t('Stock')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((i) => {
                    const qty = i.hasVariants ? (items ?? []).filter((v) => v.variantOf === i.id).reduce((a, v) => a + (stock?.get(v.id) ?? 0), 0) : stock?.get(i.id) ?? 0;
                    const bad = qty < 0 || isLow(i, qty);
                    return (
                      <tr key={i.id} className="dh-row" onClick={() => router.push(`/tabs/items/${i.id}`)}>
                        <td>
                          <b>{i.name}</b>
                          {i.hasVariants && <span className="dh-sub"> · {t('{count} variants', { count: (items ?? []).filter((v) => v.variantOf === i.id).length })}</span>}
                        </td>
                        <td>{i.code ?? ''}</td>
                        <td>{i.categoryId ? paths.get(i.categoryId) ?? '' : ''}</td>
                        <td className="r">
                          {rupees(i.rate)} <span className="dh-sub">/ {i.unit}</span>
                        </td>
                        <td className="r">{i.taxPct}%</td>
                        <td className={bad ? 'r text-danger' : 'r'}>{tracksStock(i) || i.hasVariants ? `${qtyText(qty)} ${i.unit}` : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
          <IonList className="card-list">
            {filtered.map((i) => {
              const qty = stock?.get(i.id) ?? 0;
              const bad = qty < 0 || isLow(i, qty);
              return (
                <IonItem key={i.id} routerLink={`/tabs/items/${i.id}`} detail={false} lines="none" className="card-row">
                  {i.photo ? <img slot="start" className="item-tile" src={i.photo} alt="" /> : <span slot="start" className="item-tile">{letters(i.name)}</span>}
                  <IonLabel>
                    <h2>{i.name}</h2>
                    <p>
                      {i.code ? `${i.code} · ` : ''}
                      {i.rateIncludesTax ? t('per {unit} · tax {taxPct}% incl.', { unit: i.unit, taxPct: i.taxPct }) : t('per {unit} · tax {taxPct}%', { unit: i.unit, taxPct: i.taxPct })}
                      {i.categoryId && !catId && paths.get(i.categoryId) ? ` · ${paths.get(i.categoryId)}` : ''}
                    </p>
                  </IonLabel>
                  <div slot="end" className="list-end">
                    <strong>{rupees(i.rate)}</strong>
                    {i.hasVariants && stock && (
                      <span className="stock-pill">
                        {t('{count} variants · stock {qty}', {
                          count: (items ?? []).filter((v) => v.variantOf === i.id).length,
                          qty: qtyText((items ?? []).filter((v) => v.variantOf === i.id).reduce((a, v) => a + (stock.get(v.id) ?? 0), 0)),
                        })}
                      </span>
                    )}
                    {tracksStock(i) && stock && <span className={bad ? 'stock-pill bad' : 'stock-pill'}>{t('Stock {qty}', { qty: `${qtyText(qty)} ${i.unit}` })}</span>}
                  </div>
                </IonItem>
              );
            })}
          </IonList>
          )}
        </>
      )}
      <BarcodeScanner
        isOpen={scanning}
        title={t('Scan barcode')}
        onClose={() => setScanning(false)}
        onScan={(code) => {
          setQ(code);
          return true;
        }}
      />
      <IonFab slot="fixed" vertical="bottom" horizontal="end">
        <IonButton routerLink="/tabs/items/new" className="fab-new">
          <IonIcon icon={add} slot="start" /> {t('New item')}
        </IonButton>
      </IonFab>
    </PageShell>
  );
}
