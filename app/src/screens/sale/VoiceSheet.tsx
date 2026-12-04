import { IonButton, IonContent, IonIcon, IonModal, IonSegment, IonSegmentButton, IonLabel, IonSpinner, IonTextarea, useIonToast } from '@ionic/react';
import { micOutline, stopCircleOutline } from 'ionicons/icons';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { runAi } from '../../lib/aiCredits';
import type { Item } from '../../lib/db';
import { t } from '../../lib/i18n';
import { matchOrderLines } from '../../lib/messageOrder';
import { parseSpokenOrder, speechRecognition } from '../../lib/voice';

/** R13: speak the bill in Hindi or English; the items go on the bill. */
export default function VoiceSheet({ isOpen, onClose, businessId, items, onAdd }: { isOpen: boolean; onClose: () => void; businessId: string; items: Item[]; onAdd: (it: Item, qty: number) => void }) {
  const [toast] = useIonToast();
  const [text, setText] = useState('');
  const [lang, setLang] = useState<'hi-IN' | 'en-IN'>('hi-IN');
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const rec = useRef<ReturnType<typeof speechRecognition>>(null);
  const canListen = typeof window !== 'undefined' && !!speechRecognition();

  useEffect(() => {
    if (!isOpen) {
      rec.current?.stop();
      setListening(false);
      setText('');
    }
  }, [isOpen]);

  const listen = () => {
    const r = speechRecognition();
    if (!r) return;
    r.lang = lang;
    r.interimResults = true;
    r.continuous = true;
    const before = text ? `${text.trim()}, ` : '';
    r.onresult = (e) => setText(before + Array.from(e.results).map((x) => x[0]!.transcript).join(' '));
    r.onend = () => setListening(false);
    r.onerror = (e) => {
      setListening(false);
      if (e.error !== 'no-speech' && e.error !== 'aborted') void toast({ message: t('Could not hear: {error}', { error: e.error }), duration: 2000, color: 'warning' });
    };
    rec.current = r;
    r.start();
    setListening(true);
  };

  const add = async () => {
    rec.current?.stop();
    setBusy(true);
    let lines = parseSpokenOrder(text);
    try {
      // Online with the AI on: it understands longer, mixed speech better.
      const f = await api.features();
      if (f.readOrder) {
        const r = await runAi(businessId, () => api.readOrder(businessId, text, 'voice'));
        // Not now / paused / used up: the simple reader's lines stay.
        if (r) lines = r.lines;
      }
    } catch {
      /* offline: the simple reader above */
    }
    const matched = matchOrderLines(lines, items);
    let added = 0;
    for (const m of matched) if (m.item) (onAdd(m.item, m.qty), added++);
    const missed = matched.filter((m) => !m.item).map((m) => m.name);
    setBusy(false);
    void toast({
      message: missed.length ? t('Added {n}. Not found: {list}', { n: added, list: missed.join(', ') }) : t('Added {n} items', { n: added }),
      duration: missed.length ? 4000 : 1800,
      color: missed.length ? 'warning' : 'success',
      position: 'top',
    });
    if (added) onClose();
  };

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose} initialBreakpoint={0.7} breakpoints={[0, 0.7, 1]}>
      <IonContent className="ion-padding">
        <h2>{t('Speak the bill')}</h2>
        <p className="section-note">{t('Say it like you would to a helper: “do kilo cheeni, ek packet Maggi aur teen sabun”.')}</p>
        {canListen ? (
          <>
            <IonSegment value={lang} onIonChange={(e) => setLang(e.detail.value as typeof lang)}>
              <IonSegmentButton value="hi-IN">
                <IonLabel>हिंदी</IonLabel>
              </IonSegmentButton>
              <IonSegmentButton value="en-IN">
                <IonLabel>English</IonLabel>
              </IonSegmentButton>
            </IonSegment>
            <IonButton expand="block" color={listening ? 'danger' : 'primary'} onClick={() => (listening ? rec.current?.stop() : listen())}>
              <IonIcon icon={listening ? stopCircleOutline : micOutline} slot="start" /> {listening ? t('Stop') : t('Tap and speak')}
            </IonButton>
          </>
        ) : (
          <p className="section-note">{t('Tap the mic on your keyboard and speak.')}</p>
        )}
        <IonTextarea className="field" fill="outline" autoGrow rows={3} value={text} placeholder={t('What was said shows here; you can correct it.')} onIonInput={(e) => setText(String(e.detail.value ?? ''))} />
        <IonButton expand="block" disabled={!text.trim() || busy} onClick={() => void add()}>
          {busy ? <IonSpinner name="dots" /> : t('Add to bill')}
        </IonButton>
      </IonContent>
    </IonModal>
  );
}
