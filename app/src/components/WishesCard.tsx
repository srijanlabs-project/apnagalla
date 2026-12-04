import { IonButton, IonIcon, useIonToast } from '@ionic/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { giftOutline } from 'ionicons/icons';
import { useBusiness } from '../lib/business';
import { t } from '../lib/i18n';
import { sendWish, wishSettings, wishesToday } from '../lib/wishes';

/** Home: today's birthdays and anniversaries, each sent with one tap. Shown when wishes are on. */
export default function WishesCard({ desk = false }: { desk?: boolean }) {
  const { actor, settings, profile, isOwner } = useBusiness();
  const [toast] = useIonToast();
  const s = wishSettings(settings);
  const data = useLiveQuery(() => (s.on ? wishesToday(actor.businessId) : null), [actor.businessId, s.on]);
  if (!s.on || !data) return null;
  if (!desk && data.rows.length === 0) return null;
  const left = data.rows.filter((r) => !r.sent).length;

  return (
    <section className={desk ? 'dh-card' : 'bill-card wishes-card'}>
      <h3 className={desk ? undefined : 'section-title'}>
        <span>
          <IonIcon icon={giftOutline} aria-hidden="true" /> {t('Wishes today')}
        </span>
        {isOwner && (
          <IonButton size="small" fill="clear" routerLink="/tabs/more/wishes">
            {t('Settings')}
          </IonButton>
        )}
      </h3>
      {data.rows.length === 0 ? (
        <p className="dh-empty">{t('No birthday or anniversary today.')}</p>
      ) : (
        <>
          <p className="dh-sub">{left > 0 ? t('{n} to send. Each opens WhatsApp with the message ready.', { n: left }) : t('All sent. Well done!')}</p>
          <table className="dh-mini">
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.customer.id}-${r.kind}`}>
                  <td>
                    <b>{r.customer.name}</b>
                    <span className="dh-sub">
                      {r.kind === 'birthday' ? (r.age ? t('Birthday · turns {n}', { n: r.age }) : t('Birthday')) : t('Anniversary')}
                      {s.coupon && isOwner ? ` · ${t('with a coupon')}` : ''}
                    </span>
                  </td>
                  <td className="r">
                    {r.sent ? (
                      <span className="dh-pill">{t('Sent')}</span>
                    ) : (
                      <IonButton
                        size="small"
                        onClick={() =>
                          void sendWish(actor, settings, profile.name, r).catch((e: Error) => void toast({ message: e.message, duration: 2500, color: 'danger' }))
                        }
                      >
                        {t('Send')}
                      </IonButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {data.noPermission > 0 && <p className="dh-sub">{t('{n} more have their day today but have not agreed to messages.', { n: data.noPermission })}</p>}
    </section>
  );
}
