import { IonButton, IonCard, IonCardContent, IonSpinner, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useBusiness } from '../lib/business';
import { rupees } from '../lib/format';
import { t } from '../lib/i18n';
import { dueRepeatBills, makeRepeatBill } from '../lib/repeatBills';

/** Home (owner): repeat bills that are due. One tap makes them all. */
export default function RepeatBillsCard() {
  const { actor, isOwner } = useBusiness();
  const [toast] = useIonToast();
  const [busy, setBusy] = useState(false);
  const due = useLiveQuery(() => (isOwner ? dueRepeatBills(actor.businessId) : []), [actor.businessId, isOwner]);
  if (!due?.length) return null;
  const count = due.reduce((a, d) => a + d.due.length, 0);

  const makeAll = async () => {
    setBusy(true);
    try {
      let n = 0;
      for (const d of due) for (const date of d.due) (await makeRepeatBill(actor, d.pattern, date), n++);
      void toast({ message: t('{n} bills made', { n }), duration: 2000, color: 'success' });
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <IonCard>
      <IonCardContent>
        <h2>{t('{n} repeat bills due', { n: count })}</h2>
        <p>
          {due
            .slice(0, 4)
            .map((d) => `${d.pattern.billTo?.name ?? t('Walk-in')} ${rupees(d.pattern.totals.grandTotal)}${d.due.length > 1 ? ` ×${d.due.length}` : ''}`)
            .join(' · ')}
        </p>
        <IonButton size="small" disabled={busy} onClick={() => void makeAll()}>
          {busy ? <IonSpinner name="dots" /> : t('Make them now')}
        </IonButton>
      </IonCardContent>
    </IonCard>
  );
}
