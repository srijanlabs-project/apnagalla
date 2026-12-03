import { IonContent, IonPage } from '@ionic/react';
import { useEffect, useState } from 'react';
import { rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { lastDisplay, onDisplay, type DisplayState } from '../../lib/customerDisplay';

/** R15 B8: the screen the customer sees. Open it in a second window and move it to the second monitor. */
export default function CustomerDisplayScreen() {
  const [s, setS] = useState<DisplayState | null>(lastDisplay());
  useEffect(() => onDisplay(setS), []);
  const lines = s?.lines ?? [];
  return (
    <IonPage>
      <IonContent className="customer-display">
        <div className="cd-shop">{s?.shop || 'ApnaGalla'}</div>
        {lines.length === 0 ? (
          <div className="cd-welcome">{t('Welcome!')}</div>
        ) : (
          <>
            <table className="cd-lines">
              <tbody>
                {lines.slice(-8).map((l, i) => (
                  <tr key={i}>
                    <td>{l.name}</td>
                    <td>
                      {l.qty} {l.unit}
                    </td>
                    <td>{rupees(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="cd-total">
              {t('Total')} {rupees(s!.total)}
            </div>
          </>
        )}
      </IonContent>
    </IonPage>
  );
}
