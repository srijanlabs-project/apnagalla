import { IonButton, IonItem, IonLabel, IonList, IonNote, IonSegment, IonSegmentButton, IonSpinner, useIonToast } from '@ionic/react';
import { useRef, useState } from 'react';
import PageShell from '../../components/PageShell';
import { importAggregator, readAggregatorRows, type AggDay, type Platform } from '../../lib/aggregators';
import { useBusiness } from '../../lib/business';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { readRows } from '../../lib/importer';

/** R15 T2 (owner): import the Swiggy / Zomato order report. */
export default function AggregatorImportScreen() {
  const { actor, isOwner } = useBusiness();
  const [toast] = useIonToast();
  const [platform, setPlatform] = useState<Platform>('Swiggy');
  const [days, setDays] = useState<AggDay[] | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  async function pick(f: File) {
    try {
      const r = readAggregatorRows(await readRows(f));
      if ('error' in r) return void toast({ message: r.error, duration: 3500, color: 'danger' });
      setDays(r.days);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
    }
  }

  async function run() {
    if (!days) return;
    setBusy(true);
    try {
      const r = await importAggregator(actor, platform, days);
      void toast({ message: t('{n} day bills made; {skipped} days were already in.', { n: r.bills, skipped: r.skipped }), duration: 3000, color: 'success' });
      setDays(null);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
    } finally {
      setBusy(false);
    }
  }

  if (!isOwner) return <PageShell title={t('Swiggy / Zomato orders')} backHref="/tabs/more">{t('Only the owner can import orders.')}</PageShell>;
  const gross = (days ?? []).reduce((a, d) => a + d.gross, 0);
  const cut = (days ?? []).reduce((a, d) => a + d.cut, 0);
  return (
    <PageShell title={t('Swiggy / Zomato orders')} backHref="/tabs/more">
      <IonSegment value={platform} onIonChange={(e) => setPlatform(e.detail.value as Platform)}>
        <IonSegmentButton value="Swiggy">Swiggy</IonSegmentButton>
        <IonSegmentButton value="Zomato">Zomato</IonSegmentButton>
      </IonSegment>
      <p className="section-note">
        {t('Download the order report (CSV or Excel) from the partner app and pick it here. Each day becomes one bill to {platform} on khata, and their commission and fees an expense. Record the payout as a khata payment from {platform}.', { platform })}
      </p>
      <input ref={file} type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} />
      <IonButton expand="block" fill="outline" onClick={() => file.current?.click()}>
        {t('Pick the report')}
      </IonButton>
      {days && (
        <>
          <IonList>
            {days.map((d) => (
              <IonItem key={d.date}>
                <IonLabel>
                  <h3>{dateIN(d.date)}</h3>
                  <p>{t('{n} orders', { n: d.orders })}</p>
                </IonLabel>
                <IonNote slot="end">
                  {rupees(d.gross)}
                  {d.cut > 0 && <><br /><small>− {rupees(d.cut)}</small></>}
                </IonNote>
              </IonItem>
            ))}
          </IonList>
          <p className="section-note">{t('Orders {gross}, commission and fees {cut}, payout due {net}.', { gross: rupees(gross), cut: rupees(cut), net: rupees(gross - cut) })}</p>
          <IonButton expand="block" disabled={busy || !days.length} onClick={() => void run()}>
            {busy ? <IonSpinner name="dots" /> : t('Import {n} days', { n: days.length })}
          </IonButton>
        </>
      )}
    </PageShell>
  );
}
