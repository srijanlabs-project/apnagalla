import { IonButton, IonIcon, IonInput, IonSpinner, useIonAlert, useIonToast } from '@ionic/react';
import { cloudDownloadOutline, refreshOutline } from 'ionicons/icons';
import { useRef, useState } from 'react';
import { FormSection } from '../../components/Fields';
import PageShell from '../../components/PageShell';
import { backupFileName, isLockedBackup, lockBackup, makeBackup, readBackup, restoreBackup, restorePlan, unlockBackup } from '../../lib/backup';
import { useBusiness } from '../../lib/business';
import { shareFile } from '../../lib/exportTable';
import { dateIN } from '../../lib/format';
import { t } from '../../lib/i18n';

/** One-tap backup file of the whole store, and restore from it (owner). */
export default function FullBackupScreen() {
  const { actor, profile, isOwner } = useBusiness();
  const [toast] = useIonToast();
  const [alert] = useIonAlert();
  const [busy, setBusy] = useState<'make' | 'read' | null>(null);
  const [password, setPassword] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const fail = (e: unknown) => void toast({ message: (e as Error).message, duration: 3000, color: 'danger' });
  if (!isOwner) return <PageShell title={t('Backup and restore')} backHref="/tabs/more">{t('Only the owner can do this.')}</PageShell>;

  async function backUp() {
    setBusy('make');
    try {
      const b = await makeBackup(actor.businessId, profile.name);
      if (password && password.length < 6) throw new Error(t('Use a password of at least 6 characters'));
      const body = password ? await lockBackup(b, password) : JSON.stringify(b);
      const r = await shareFile(backupFileName(profile.name), new Blob([body], { type: 'application/json' }), t('ApnaGalla backup of {store}', { store: profile.name }));
      if (r === 'downloaded') void toast({ message: t('Backup file downloaded'), duration: 1800 });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  async function restore(f: File) {
    setBusy('read');
    try {
      const text = await f.text();
      let b;
      if (isLockedBackup(text)) {
        const pw = window.prompt(t('This backup is locked. Enter its password:')) ?? '';
        b = await unlockBackup(text, pw);
      } else b = readBackup(text);
      if (b.businessId !== actor.businessId) throw new Error(t('This backup is of another store ({name})', { name: b.storeName }));
      const plan = await restorePlan(b);
      const count = plan.reduce((a, p) => a + p.rows.length, 0);
      if (!count) {
        void toast({ message: t('Nothing to restore: everything in the file is already here'), duration: 2500 });
        return;
      }
      void alert({
        header: t('Restore {n} records?', { n: count }),
        message: t('From the backup of {date}. Missing, deleted and older records come back; nothing newer here is changed.', { date: dateIN(b.at.slice(0, 10)) }),
        buttons: [
          { text: t('Cancel'), role: 'cancel' },
          {
            text: t('Restore'),
            handler: () =>
              void restoreBackup(actor, b)
                .then((n) => toast({ message: t('{n} records restored', { n }), duration: 2500, position: 'top', color: 'success' }))
                .catch(fail),
          },
        ],
      });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <PageShell title={t('Backup and restore')} backHref="/tabs/more">
      <FormSection title={t('Back up now')} note={t('One file with everything in this store: bills, customers, items, stock, money and settings. Share it to Google Drive or WhatsApp yourself, or save it on the phone. Your data is also kept safe on the ApnaGalla server.')}>
        <IonInput className="field" fill="outline" labelPlacement="floating" type="password" label={t('Password to lock the file (optional)')} helperText={t('Then nobody can open the file without it. Keep it safe: it cannot be recovered.')} value={password} onIonInput={(e) => setPassword(String(e.detail.value ?? ''))} />
        <IonButton expand="block" disabled={!!busy} onClick={() => void backUp()}>
          {busy === 'make' ? <IonSpinner name="dots" /> : <IonIcon icon={cloudDownloadOutline} slot="start" />} {t('Back up now')}
        </IonButton>
      </FormSection>
      <FormSection title={t('Restore')} note={t('Choose a backup file of this store. Anything missing or deleted here comes back; newer work is kept.')}>
        <IonButton expand="block" fill="outline" disabled={!!busy} onClick={() => file.current?.click()}>
          {busy === 'read' ? <IonSpinner name="dots" /> : <IonIcon icon={refreshOutline} slot="start" />} {t('Restore from a backup file')}
        </IonButton>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void restore(f);
          }}
        />
      </FormSection>
    </PageShell>
  );
}
