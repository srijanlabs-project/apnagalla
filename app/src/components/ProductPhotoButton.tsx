import { IonButton, IonIcon, IonSpinner, useIonToast } from '@ionic/react';
import { cameraOutline } from 'ionicons/icons';
import { useEffect, useState } from 'react';
import { api, NetworkError } from '../lib/api';
import { runAi } from '../lib/aiCredits';
import AiLine from './AiLine';
import { useBusiness } from '../lib/business';
import type { Item } from '../lib/db';
import { fileToResizedDataUrl } from '../lib/format';
import { t } from '../lib/i18n';
import { usePhotoSource } from './PhotoSource';

/** R15 I4: photo of the pack → name, MRP, barcode, HSN and GST filled in. Shown on a new item. */
export default function ProductPhotoButton({ onRead }: { onRead: (x: Partial<Item>) => void }) {
  const { actor, settings } = useBusiness();
  const [toast] = useIonToast();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api
      .features()
      .then((f) => setOn(!!f.readProduct))
      .catch(() => setOn(false));
  }, []);
  const src = usePhotoSource((f) => void read(f));

  async function read(file: File) {
    setBusy(true);
    try {
      const photo = await fileToResizedDataUrl(file, 1200, true);
      const r = await runAi(actor.businessId, () => api.readProduct(actor.businessId, photo.split(',')[1]!, 'image/jpeg'));
      if (!r) return;
      const p = r.product;
      const mrp = Math.round(p.mrp * 100);
      onRead({
        name: p.name.trim(),
        ...(mrp > 0 ? { mrp, rate: mrp } : {}),
        ...(/^[0-9]{8,14}$/.test(p.barcode) ? { barcode: p.barcode } : {}),
        ...(/^[0-9]{4,8}$/.test(p.hsn) ? { hsn: p.hsn } : {}),
        ...(settings.taxRates.includes(p.taxPct) ? { taxPct: p.taxPct } : {}),
        ...(settings.units.includes(p.unit) ? { unit: p.unit } : {}),
        photo,
      });
      void toast({ message: t('Read from the photo. Check the price and GST before saving.'), duration: 3000, position: 'top', color: 'warning' });
    } catch (e) {
      void toast({ message: e instanceof NetworkError ? t('Reading a photo needs the internet.') : (e as Error).message, duration: 3000, position: 'top', color: 'danger' });
    } finally {
      setBusy(false);
    }
  }

  if (!on) return null;
  return (
    <>
      {src.inputs}
      <IonButton expand="block" fill="outline" disabled={busy} onClick={src.open}>
        {busy ? <IonSpinner name="dots" /> : <IonIcon slot="start" icon={cameraOutline} />}
        {t('Fill from a photo of the pack')}
      </IonButton>
      <AiLine feature="product" />
    </>
  );
}
