import { IonButton, IonItem, IonLabel, IonList, IonListHeader, IonNote, useIonToast } from '@ionic/react';
import { useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import PageShell from '../../components/PageShell';
import { reconcile, readStatement, type Recon } from '../../lib/bankRecon';
import { useBusiness } from '../../lib/business';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { readRows } from '../../lib/importer';

/** R15 R3 (owner): match the bank's statement with this account's bank book. */
export default function BankReconScreen() {
  const { id = '' } = useParams();
  const { actor, isOwner } = useBusiness();
  const [toast] = useIonToast();
  const [r, setR] = useState<Recon | null>(null);
  const file = useRef<HTMLInputElement>(null);

  async function pick(f: File) {
    try {
      const lines = readStatement(await readRows(f));
      if ('error' in lines) return void toast({ message: t(lines.error), duration: 3500, color: 'danger' });
      const res = await reconcile(actor.businessId, id, lines);
      if (!res) return void toast({ message: t('Not found'), duration: 2000, color: 'danger' });
      setR(res);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
    }
  }

  const back = `/tabs/bank/${id}`;
  if (!isOwner) return <PageShell title={t('Match bank statement')} backHref={back}>{t('Only the owner can see this.')}</PageShell>;
  return (
    <PageShell title={t('Match bank statement')} backHref={back}>
      <p className="section-note">{t('Download the statement from net banking as CSV or Excel and pick it here. Each line is matched with an entry of the same amount within 3 days.')}</p>
      <input
        ref={file}
        type="file"
        accept=".csv,.xlsx,.xls"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pick(f);
        }}
      />
      <IonButton expand="block" fill="outline" onClick={() => file.current?.click()}>
        {t('Pick the statement')}
      </IonButton>
      {r && (
        <>
          <div className="dash-grid">
            <div className="dash-card">
              <span>{t('Matched')}</span>
              <strong>{r.matched.length}</strong>
            </div>
            <div className="dash-card">
              <span>{t('Only in the bank')}</span>
              <strong className={r.onlyInBank.length ? 'text-danger' : undefined}>{r.onlyInBank.length}</strong>
            </div>
            <div className="dash-card">
              <span>{t('Only in the app')}</span>
              <strong className={r.onlyInApp.length ? 'text-danger' : undefined}>{r.onlyInApp.length}</strong>
            </div>
          </div>
          {r.onlyInBank.length > 0 && (
            <IonList inset>
              <IonListHeader>
                <IonLabel>{t('In the bank, not in the app')}</IonLabel>
              </IonListHeader>
              <p className="section-note">{t('Add these in the app: a payment received, an expense, bank charges or interest.')}</p>
              {r.onlyInBank.map((l, i) => (
                <IonItem key={i}>
                  <IonLabel className="ion-text-wrap">
                    <h3>{l.narration || '—'}</h3>
                    <p>{dateIN(l.date)}</p>
                  </IonLabel>
                  <IonNote slot="end" color={l.amount < 0 ? 'danger' : 'success'}>
                    {l.amount < 0 ? '−' : '+'}
                    {rupees(Math.abs(l.amount))}
                  </IonNote>
                </IonItem>
              ))}
            </IonList>
          )}
          {r.onlyInApp.length > 0 && (
            <IonList inset>
              <IonListHeader>
                <IonLabel>{t('In the app, not in the bank')}</IonLabel>
              </IonListHeader>
              <p className="section-note">{t('Check these: a cheque not yet cleared, a payment put in the wrong account, or one entered twice.')}</p>
              {r.onlyInApp.map((l, i) => (
                <IonItem key={i} routerLink={l.href} detail={!!l.href}>
                  <IonLabel className="ion-text-wrap">
                    <h3>{l.label}</h3>
                    <p>{dateIN(l.date)}</p>
                  </IonLabel>
                  <IonNote slot="end" color={l.amount < 0 ? 'danger' : 'success'}>
                    {l.amount < 0 ? '−' : '+'}
                    {rupees(Math.abs(l.amount))}
                  </IonNote>
                </IonItem>
              ))}
            </IonList>
          )}
          {!r.onlyInBank.length && !r.onlyInApp.length && <p className="section-note">{t('Everything matches.')}</p>}
        </>
      )}
    </PageShell>
  );
}
