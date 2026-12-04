import { IonBackButton, IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonPage, IonRouterLink, IonTitle, IonToolbar } from '@ionic/react';
import { chevronDown } from 'ionicons/icons';
import type { ReactNode } from 'react';
import SyncBadge from './SyncBadge';

interface Props {
  title: string;
  backHref?: string;
  children: ReactNode;
  padded?: boolean;
  /** Makes the title a link with a ▾ (e.g. the store switcher on Home). */
  titleLink?: string;
  /** Buttons at the right of the title bar (before the sync badge). */
  headerEnd?: ReactNode;
  /** A bar fixed at the bottom (main actions), always in reach of the thumb. */
  footer?: ReactNode;
  /** A round badge before the title (the store's letters or logo on Home). */
  avatar?: ReactNode;
  /** A small grey line under the title (e.g. the date and who is signed in). */
  subtitle?: string;
}

export default function PageShell({ title, backHref, children, padded = true, titleLink, headerEnd, footer, avatar, subtitle }: Props) {
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          {backHref && (
            <IonButtons slot="start">
              <IonBackButton defaultHref={backHref} />
            </IonButtons>
          )}
          {avatar || subtitle ? (
            <div slot="start" className="page-head">
              {avatar && <div className="page-avatar">{avatar}</div>}
              <div className="page-head-text">
                {titleLink ? (
              <IonRouterLink routerLink={titleLink} color="dark" className="title-link">
                {title}
                <IonIcon icon={chevronDown} aria-hidden="true" />
              </IonRouterLink>
            ) : (
                  <strong>{title}</strong>
                )}
                {subtitle && <small>{subtitle}</small>}
              </div>
            </div>
          ) : (
            <IonTitle>
              {titleLink ? (
              <IonRouterLink routerLink={titleLink} color="dark" className="title-link">
                {title}
                <IonIcon icon={chevronDown} aria-hidden="true" />
              </IonRouterLink>
            ) : (
                title
              )}
            </IonTitle>
          )}
          <IonButtons slot="end">
            {headerEnd}
            <SyncBadge />
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className={padded ? 'ion-padding' : undefined}>{children}</IonContent>
      {footer && <IonFooter className="action-footer">{footer}</IonFooter>}
    </IonPage>
  );
}
