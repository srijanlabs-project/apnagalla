import { IonButton, IonCard, IonCardContent, IonIcon, IonNote, IonTextarea, useIonToast } from '@ionic/react';
import { todayISO } from '@invoice/shared';
import { checkmarkCircleOutline, closeOutline, notificationsOutline } from 'ionicons/icons';
import { useCallback, useEffect, useState } from 'react';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { confirmUpi, parseUpiText, upiCandidates, upiInbox, type UpiCandidate, type UpiMessage, type UpiParsed } from '../../lib/upiMatch';

interface Row {
  msg: UpiMessage;
  parsed: UpiParsed | null;
  found: UpiCandidate[];
}

/** More → UPI received: money that came in by UPI, matched to open bills and khata. */
export default function UpiMatchScreen() {
  const { actor } = useBusiness();
  const [toast] = useIonToast();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [canListen, setCanListen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [paste, setPaste] = useState('');

  const load = useCallback(async () => {
    const st = await upiInbox.status();
    setEnabled(st.enabled);
    setCanListen(st.available);
    const list = await upiInbox.list();
    setRows(
      await Promise.all(
        list.map(async (msg) => {
          const parsed = parseUpiText(msg.text);
          return { msg, parsed, found: parsed ? await upiCandidates(actor.businessId, parsed, msg.at) : [] };
        }),
      ),
    );
  }, [actor.businessId]);

  useEffect(() => {
    void load();
    const again = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load]);

  const addPasted = async () => {
    const msg: UpiMessage = { id: `paste-${Date.now()}`, text: paste.trim(), at: Date.now() };
    const parsed = parseUpiText(msg.text);
    if (!parsed) return void toast({ message: t('No amount found in that message'), duration: 2000, color: 'warning' });
    setRows((r) => [{ msg, parsed, found: [] }, ...r]);
    setPaste('');
    const found = await upiCandidates(actor.businessId, parsed, msg.at);
    setRows((r) => r.map((x) => (x.msg.id === msg.id ? { ...x, found } : x)));
  };

  const done = async (row: Row) => {
    await upiInbox.remove([row.msg.id]);
    setRows((r) => r.filter((x) => x.msg.id !== row.msg.id));
  };

  const confirm = async (row: Row, c: UpiCandidate) => {
    try {
      await confirmUpi(actor, c, row.parsed!, new Date(row.msg.at).toISOString().slice(0, 10) || todayISO());
      void toast({ message: t('{amount} recorded for {who}', { amount: rupees(row.parsed!.amount), who: c.label }), duration: 1800, color: 'success' });
      await done(row);
    } catch (e) {
      void toast({ message: (e as Error).message, duration: 2500, color: 'danger' });
    }
  };

  return (
    <PageShell title={t('UPI received')} backHref="/tabs/more">
      {canListen && enabled === false && (
        <IonCard className="demo-card">
          <IonCardContent>
            <h2>{t('Match UPI payments by itself')}</h2>
            <p>{t('Allow ApnaGalla to read "money received" alerts from your UPI, soundbox and bank apps. It finds the bill or khata with the same amount; you tap to confirm. Messages stay on this phone.')}</p>
            <IonButton onClick={() => void upiInbox.openSettings()}>
              <IonIcon icon={notificationsOutline} slot="start" /> {t('Allow notification access')}
            </IonButton>
          </IonCardContent>
        </IonCard>
      )}
      <IonTextarea className="field" fill="outline" labelPlacement="floating" label={t('Or paste a UPI / bank message')} autoGrow rows={2} value={paste} onIonInput={(e) => setPaste(String(e.detail.value ?? ''))} />
      <IonButton expand="block" fill="outline" disabled={paste.trim().length < 5} onClick={() => void addPasted()}>
        {t('Find the bill')}
      </IonButton>

      {rows.length === 0 && <p className="section-note">{enabled ? t('No new UPI payments. They show here as they come in.') : t('Nothing to match yet.')}</p>}
      {rows.map((row) => (
        <IonCard key={row.msg.id}>
          <IonCardContent>
            <h2>
              {row.parsed ? rupees(row.parsed.amount) : t('Amount not found')} {row.parsed?.payer && <IonNote>· {row.parsed.payer}</IonNote>}
            </h2>
            <p className="section-note">
              {new Date(row.msg.at).toLocaleString()} · {row.msg.text.slice(0, 140)}
            </p>
            {row.found.length === 0 && row.parsed && <p>{t('No open bill or khata of this amount.')}</p>}
            {row.found.map((c, i) => (
              <IonButton key={i} size="small" fill={i === 0 ? 'solid' : 'outline'} onClick={() => void confirm(row, c)}>
                <IonIcon icon={checkmarkCircleOutline} slot="start" />
                {c.kind === 'bill' ? t('Bill {label}', { label: c.label }) : t('Khata: {label}', { label: c.label })}
              </IonButton>
            ))}
            <IonButton size="small" fill="clear" color="medium" onClick={() => void done(row)}>
              <IonIcon icon={closeOutline} slot="start" /> {t('Not a sale')}
            </IonButton>
          </IonCardContent>
        </IonCard>
      ))}
    </PageShell>
  );
}
