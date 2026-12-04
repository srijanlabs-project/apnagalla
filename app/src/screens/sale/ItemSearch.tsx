import { IonButton, IonIcon, IonSearchbar } from '@ionic/react';
import { barcodeOutline, micOutline } from 'ionicons/icons';
import { useState } from 'react';
import VoiceSheet from './VoiceSheet';
import { t } from '../../lib/i18n';
import type { SaleCtx } from './saleTypes';
import { useBusiness } from '../../lib/business';
import { extraOn } from '../../lib/shopExtras';

/** "3*rice" or "2.5 x sugar": quantity first, then the item (keyboard billing). */
export function splitQty(s: string): { qty: number; text: string } | null {
  const m = /^(\d+(?:\.\d+)?)\s*[*xX]\s*(.+)$/.exec(s.trim());
  if (!m) return null;
  const qty = Number(m[1]);
  return qty > 0 ? { qty, text: m[2]!.trim() } : null;
}

/** The search box and barcode button. */
export default function ItemSearch({ c }: { c: SaleCtx }) {
  const { q, setQ, items, matches, addItem, byBarcode, setScanning } = c;
  const [voice, setVoice] = useState(false);
  // Voice billing is a shop feature, off unless the shop turns it on (it uses the phone's speech service).
  const voiceOn = extraOn(useBusiness().settings, 'voice');
  return (
    <>
          <div className="search-row sale-search">
            <IonSearchbar
              value={q}
              onIonInput={(e) => setQ(String(e.detail.value ?? ''))}
              // A USB / Bluetooth scanner types the code and presses Enter.
              onKeyDown={(e) => {
                if (e.key === 'Enter' && q.trim()) {
                  const code = q.trim();
                  const withQty = splitQty(code);
                  if ((items ?? []).some((i) => i.barcode === code)) byBarcode(code);
                  else if (withQty) {
                    const hit = (items ?? []).find((i) => i.barcode === withQty.text) ?? (items ?? []).find((i) => i.name.toLowerCase().includes(withQty.text.toLowerCase()));
                    if (hit) addItem(hit, withQty.qty);
                  } else if (matches.length >= 1) addItem(matches[0]!); // Enter adds the top match
                }
              }}
              placeholder={t('Search item or type barcode (3*rice adds 3)')}
              debounce={0}
            />
            {voiceOn && (
              <IonButton fill="clear" onClick={() => setVoice(true)} aria-label={t('Speak the bill')}>
                <IonIcon icon={micOutline} slot="icon-only" />
              </IonButton>
            )}
            <IonButton className="scan-btn" onClick={() => setScanning(true)} aria-label={t('Scan barcode')}>
              <IonIcon icon={barcodeOutline} slot="icon-only" />
            </IonButton>
          </div>
          {voiceOn && <VoiceSheet isOpen={voice} onClose={() => setVoice(false)} businessId={c.actor.businessId} items={items ?? []} onAdd={addItem} />}
    </>
  );
}
