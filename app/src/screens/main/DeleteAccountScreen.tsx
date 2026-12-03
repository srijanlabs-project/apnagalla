import { IonButton, IonInput, IonItem, IonList, IonText } from '@ionic/react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PageShell from '../../components/PageShell';
import { errorMessage } from '../../lib/api';
import { t } from '../../lib/i18n';
import { useSession } from '../../lib/session';

/**
 * More → Delete my account (Google Play account-deletion rule). Deletes this login and every store
 * it owns on the server, then wipes this phone. Needs internet; the user types DELETE to confirm.
 */
export default function DeleteAccountScreen() {
  const { me, deleteAccount } = useSession();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owned = (me?.memberships ?? []).filter((m) => m.role === 'owner');
  const ready = typed.trim().toUpperCase() === 'DELETE' && !busy;

  async function onDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount();
      navigate('/', { replace: true });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <PageShell title={t('Delete my account')} backHref="/tabs/more">
      <p>{t('This deletes your login and, for good, every store you own with all its bills, khata, customers, items, stock, staff and backups held by ApnaGalla. In stores where you are staff, you are removed; those stores keep the bills you made.')}</p>
      {owned.length > 0 && (
        <IonList inset>
          {owned.map((m) => (
            <IonItem key={m.businessId} lines="full">
              {t('Store to be deleted: {name}', { name: m.businessName })}
            </IonItem>
          ))}
        </IonList>
      )}
      <p>
        <strong>{t('This cannot be undone.')}</strong> {t('Download a backup first from More → Backup and restore.')}
      </p>
      <IonInput
        label={t('Type DELETE to confirm')}
        labelPlacement="stacked"
        fill="outline"
        value={typed}
        autocapitalize="characters"
        onIonInput={(e) => setTyped(String(e.detail.value ?? ''))}
      />
      {error && (
        <IonText color="danger">
          <p>{error}</p>
        </IonText>
      )}
      <IonButton expand="block" color="danger" className="ion-margin-top" disabled={!ready} onClick={() => void onDelete()}>
        {busy ? t('Deleting…') : t('Delete my account')}
      </IonButton>
    </PageShell>
  );
}
