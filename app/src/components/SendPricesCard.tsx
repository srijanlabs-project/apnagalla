import { IonButton, IonCheckbox, IonItem, IonLabel, IonList, IonSpinner, useIonToast } from '@ionic/react';
import { useState } from 'react';
import { api } from '../lib/api';
import { useBusiness } from '../lib/business';
import { db } from '../lib/db';
import { t } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FormSection } from './Fields';

/** R14 (owner of 2+ stores): send this store's item prices to the other stores. */
export default function SendPricesCard() {
  const { actor, isOwner } = useBusiness();
  const { me } = useSession();
  const [toast] = useIonToast();
  const others = (me?.memberships ?? []).filter((m) => m.role === 'owner' && m.businessId !== actor.businessId);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  if (!isOwner || !others.length) return null;

  const send = async () => {
    setBusy(true);
    try {
      const items = (await db.items.where('businessId').equals(actor.businessId).filter((i) => !i.deleted).toArray()).map((i) => ({ name: i.name, barcode: i.barcode || null, rate: Math.round(i.rate), mrp: i.mrp != null ? Math.round(i.mrp) : null }));
      const r = await api.sendPrices(actor.businessId, [...picked], items);
      const updated = r.stores.reduce((a, s) => a + s.updated, 0);
      void toast({ message: t('{n} prices changed in {stores} stores. They show there after the next sync.', { n: updated, stores: r.stores.length }), duration: 3500, color: 'success' });
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormSection title={t('Same prices in my other stores')} note={t('Sends every item’s price and MRP from this store to the stores you pick. Items are matched by barcode, else by name; items the other store doesn’t have are skipped.')}>
      <IonList lines="none">
        {others.map((m) => (
          <IonItem key={m.businessId}>
            <IonCheckbox
              slot="start"
              checked={picked.has(m.businessId)}
              onIonChange={(e) => {
                const next = new Set(picked);
                if (e.detail.checked) next.add(m.businessId);
                else next.delete(m.businessId);
                setPicked(next);
              }}
            />
            <IonLabel>{m.businessName}</IonLabel>
          </IonItem>
        ))}
      </IonList>
      <IonButton expand="block" fill="outline" disabled={!picked.size || busy} onClick={() => void send()}>
        {busy ? <IonSpinner name="dots" /> : t('Send prices to {n} stores', { n: picked.size })}
      </IonButton>
    </FormSection>
  );
}
