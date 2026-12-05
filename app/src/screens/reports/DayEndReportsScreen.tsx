import { IonItem, IonLabel, IonList, IonNote, IonSpinner, useIonToast } from '@ionic/react';
import { todayISO } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import { db } from '../../lib/db';
import { shareDayEndReport } from '../../lib/dayEndReport';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';

/** Every closed day, newest first; tapping one makes its day-end report PDF to share again. */
export default function DayEndReportsScreen() {
  const { actor } = useBusiness();
  const [toast] = useIonToast();
  const [busy, setBusy] = useState<string | null>(null);
  const closes = useLiveQuery(
    () =>
      db.dayCloses
        .where('businessId')
        .equals(actor.businessId)
        .filter((c) => !c.deleted && !c.date.startsWith('open:'))
        .toArray()
        .then((l) => l.sort((a, b) => b.date.localeCompare(a.date))),
    [actor.businessId],
  );
  const today = todayISO();
  const share = (date: string) => {
    setBusy(date);
    void shareDayEndReport(actor.businessId, date)
      .catch((e: Error) => toast({ message: e.message, duration: 3000, position: 'top', color: 'danger' }))
      .finally(() => setBusy(null));
  };

  return (
    <PageShell title={t('Day-end reports')} backHref="/tabs/reports">
      <p className="section-note ion-padding-horizontal">{t('A report is made when the counter is closed. Tap a day to share its PDF on WhatsApp or save it.')}</p>
      <IonList inset>
        {!closes?.some((c) => c.date === today) && (
          <IonItem button detail={false} disabled={busy != null} onClick={() => share(today)}>
            <IonLabel>
              <h3>{t('Today')}</h3>
              <p>{t('Not closed yet: the report shows the day so far.')}</p>
            </IonLabel>
            {busy === today && <IonSpinner slot="end" name="crescent" />}
          </IonItem>
        )}
        {closes?.map((c) => (
          <IonItem key={c.id} button detail={false} disabled={busy != null} onClick={() => share(c.date)}>
            <IonLabel>
              <h3>{c.date === today ? t('Today') : dateIN(c.date)}</h3>
              <p>
                {t('Counted {counted} by {name}', { counted: rupees(c.counted), name: c.closedByName ?? '' })}
              </p>
            </IonLabel>
            {busy === c.date ? (
              <IonSpinner slot="end" name="crescent" />
            ) : (
              <IonNote slot="end" className={c.difference < 0 ? 'text-danger' : c.difference > 0 ? 'text-success' : ''}>
                {c.difference === 0 ? t('Matches') : c.difference < 0 ? t('Short {amount}', { amount: rupees(-c.difference) }) : t('Extra {amount}', { amount: rupees(c.difference) })}
              </IonNote>
            )}
          </IonItem>
        ))}
        {closes?.length === 0 && (
          <IonItem lines="none">
            <IonNote>{t('No day has been closed yet.')}</IonNote>
          </IonItem>
        )}
      </IonList>
    </PageShell>
  );
}
