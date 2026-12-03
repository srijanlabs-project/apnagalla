import { IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonLabel, IonList, IonModal, IonNote, IonSpinner, IonTitle, IonToolbar, useIonToast } from '@ionic/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { t } from '../../lib/i18n';

type Release = Awaited<ReturnType<typeof api.adminAppReleases>>['releases'][number];

/** Admin: upload the signed Android APK served at /download (the newest three are kept). */
export default function AdminDownload({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [toast] = useIonToast();
  const [rows, setRows] = useState<Release[] | null>(null);
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(() => {
    api.adminAppReleases().then((r) => setRows(r.releases)).catch(() => setRows([]));
  }, []);
  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  async function upload() {
    if (!file || !version.trim()) return;
    setBusy(true);
    try {
      await api.adminUploadApk(version.trim(), notes.trim(), file);
      void toast({ message: t('Uploaded. It is now on /download.'), duration: 2500, color: 'success' });
      setFile(null);
      setVersion('');
      setNotes('');
      load();
    } catch (e) {
      void toast({ message: errorMessage(e), duration: 3500, color: 'danger' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('App download (APK)')}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>{t('Close')}</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <p className="section-note">{t('Upload the signed release APK from Android Studio. Phones without the Play Store download it from apnagalla.srijanlabs.in/download.')}</p>
        <input ref={input} type="file" accept=".apk,application/vnd.android.package-archive" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <IonButton fill="outline" onClick={() => input.current?.click()}>
          {file ? `${file.name} · ${(file.size / 1_048_576).toFixed(1)} MB` : t('Pick the .apk file')}
        </IonButton>
        <IonInput className="field" fill="outline" labelPlacement="stacked" label={t('Version (e.g. 1.0.3)')} value={version} onIonInput={(e) => setVersion(String(e.detail.value ?? ''))} />
        <IonInput className="field" fill="outline" labelPlacement="stacked" label={t('What is new (optional)')} value={notes} onIonInput={(e) => setNotes(String(e.detail.value ?? ''))} />
        <IonButton expand="block" disabled={!file || !version.trim() || busy} onClick={() => void upload()}>
          {busy ? <IonSpinner name="dots" /> : t('Upload')}
        </IonButton>
        <IonList>
          {(rows ?? []).map((r, i) => (
            <IonItem key={r.sha256}>
              <IonLabel>
                <h3>
                  {r.version}
                  {i === 0 ? ` · ${t('on /download')}` : ''}
                </h3>
                <p>{r.notes}</p>
              </IonLabel>
              <IonNote slot="end">
                {(r.size / 1_048_576).toFixed(1)} MB
                <br />
                {r.createdAt.slice(0, 10)}
              </IonNote>
            </IonItem>
          ))}
        </IonList>
        <IonButton fill="clear" href="/download" target="_blank">
          {t('Open the download page')}
        </IonButton>
      </IonContent>
    </IonModal>
  );
}
