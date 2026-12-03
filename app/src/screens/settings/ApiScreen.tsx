import { IonButton, IonItem, IonItemOption, IonItemOptions, IonItemSliding, IonLabel, IonList, IonListHeader, IonNote, useIonAlert, useIonToast } from '@ionic/react';
import { useCallback, useEffect, useState } from 'react';
import PageShell from '../../components/PageShell';
import { api, errorMessage } from '../../lib/api';
import { useBusiness } from '../../lib/business';
import { dateIN } from '../../lib/format';
import { t } from '../../lib/i18n';

type Data = Awaited<ReturnType<typeof api.openApi>>;
const EVENTS = ['invoice.saved', 'payment.saved', 'customer.saved', 'item.saved'];

/** R15 X5 (owner): API keys to read bills, items and customers, and webhooks told when they are saved. */
export default function ApiScreen() {
  const { actor, isOwner } = useBusiness();
  const [data, setData] = useState<Data | null>(null);
  const [alert] = useIonAlert();
  const [toast] = useIonToast();
  const fail = useCallback((e: unknown) => void toast({ message: errorMessage(e), duration: 3000, color: 'danger' }), [toast]);
  const load = useCallback(() => {
    api.openApi(actor.businessId).then(setData).catch(fail);
  }, [actor.businessId, fail]);
  useEffect(load, [load]);

  const showOnce = (header: string, value: string) =>
    void alert({
      header,
      message: t('Copy it now: it is shown only once. Keep it secret like a password.'),
      inputs: [{ name: 'v', value, attributes: { readonly: true } }],
      buttons: [{ text: t('Copy'), handler: () => void navigator.clipboard?.writeText(value) }, { text: t('Done') }],
    });

  const newKey = () =>
    void alert({
      header: t('New API key'),
      inputs: [{ name: 'name', placeholder: t('What is it for? (Tally sync, website…)') }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Make key'),
          handler: (v: { name: string }) => {
            if (!v.name.trim()) return false;
            api
              .createApiKey(actor.businessId, v.name.trim())
              .then((k) => {
                showOnce(t('Your API key'), k.key);
                load();
              })
              .catch(fail);
            return true;
          },
        },
      ],
    });

  const newHook = () =>
    void alert({
      header: t('New webhook'),
      message: t('We POST each saved bill, payment, customer or item to this https address, signed with the secret.'),
      inputs: [{ name: 'url', type: 'url', placeholder: 'https://example.com/apnagalla' }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Add'),
          handler: (v: { url: string }) => {
            api
              .createWebhook(actor.businessId, v.url.trim(), EVENTS)
              .then((w) => {
                showOnce(t('Webhook secret'), w.secret);
                load();
              })
              .catch(fail);
          },
        },
      ],
    });

  if (!isOwner)
    return (
      <PageShell title={t('API and webhooks')} backHref="/tabs/more">
        {t('Only the owner can see this.')}
      </PageShell>
    );
  return (
    <PageShell title={t('API and webhooks')} backHref="/tabs/more" padded={false}>
      <p className="section-note ion-padding-horizontal">
        {t('For your own software or website. Read with GET /v1/open/invoices (also payments, items, customers) and the header Authorization: Bearer <key>. Dates: ?from=YYYY-MM-DD&to=YYYY-MM-DD.')}
      </p>
      <IonList inset>
        <IonListHeader>
          <IonLabel>{t('API keys')}</IonLabel>
          <IonButton onClick={newKey}>{t('New key')}</IonButton>
        </IonListHeader>
        {(data?.keys ?? []).map((k) => (
          <IonItemSliding key={k.id}>
            <IonItem>
              <IonLabel>
                <h3>{k.name}</h3>
                <p>
                  {k.prefix}… · {k.lastUsedAt ? t('Last used {date}', { date: dateIN(k.lastUsedAt.slice(0, 10)) }) : t('Not used yet')}
                </p>
              </IonLabel>
            </IonItem>
            <IonItemOptions side="end">
              <IonItemOption color="danger" onClick={() => void api.revokeApiKey(actor.businessId, k.id).then(load, fail)}>
                {t('Remove')}
              </IonItemOption>
            </IonItemOptions>
          </IonItemSliding>
        ))}
      </IonList>
      <IonList inset>
        <IonListHeader>
          <IonLabel>{t('Webhooks')}</IonLabel>
          <IonButton onClick={newHook}>{t('Add')}</IonButton>
        </IonListHeader>
        {(data?.webhooks ?? []).map((w) => (
          <IonItemSliding key={w.id}>
            <IonItem>
              <IonLabel className="ion-text-wrap">
                <h3>{w.url}</h3>
                <p>{w.events.join(', ')}</p>
              </IonLabel>
              {w.lastAt && (
                <IonNote slot="end" color={w.lastError ? 'danger' : 'success'}>
                  {w.lastError ?? w.lastStatus}
                </IonNote>
              )}
            </IonItem>
            <IonItemOptions side="end">
              <IonItemOption color="danger" onClick={() => void api.deleteWebhook(actor.businessId, w.id).then(load, fail)}>
                {t('Remove')}
              </IonItemOption>
            </IonItemOptions>
          </IonItemSliding>
        ))}
      </IonList>
    </PageShell>
  );
}
