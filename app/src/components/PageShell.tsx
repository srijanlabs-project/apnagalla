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
  /** A large bold title (the main tabs: More, Customers, Invoices, Items). */
  big?: boolean;
  /** Fixed under the title, on the header's white (search box, tabs, buttons). */
  below?: ReactNode;
  /** Extra class on the content (desk-wide: a wider page on the desktop website). */
  contentClass?: string;
}

export default function PageShell({ title, backHref, children, padded = true, titleLink, headerEnd, footer, avatar, subtitle, big, below, contentClass }: Props) {
  const text = titleLink ? (
    <IonRouterLink routerLink={titleLink} color="dark" className="title-link">
      {title}
      <IonIcon icon={chevronDown} aria-hidden="true" />
    </IonRouterLink>
  ) : null;
  return (
    <IonPage>
      <IonHeader className={below ? 'header-with-below' : undefined}>
        <IonToolbar>
          {backHref && (
            <IonButtons slot="start">
              <IonBackButton defaultHref={backHref} />
            </IonButtons>
          )}
          {big ? (
            <div slot="start" className="page-head big">
              <h1>{title}</h1>
            </div>
          ) : avatar || subtitle ? (
            <div slot="start" className="page-head">
              {avatar}
              <div className="page-head-text">
                {text ?? <strong>{title}</strong>}
                {subtitle && <small>{subtitle}</small>}
              </div>
            </div>
          ) : (
            <IonTitle>{text ?? title}</IonTitle>
          )}
          <IonButtons slot="end">
            {headerEnd}
            <SyncBadge />
          </IonButtons>
        </IonToolbar>
        {below && <div className="header-below">{below}</div>}
      </IonHeader>
      <IonContent className={[padded ? 'ion-padding' : '', contentClass ?? ''].join(' ').trim() || undefined}>{children}</IonContent>
      {footer && <IonFooter className="action-footer">{footer}</IonFooter>}
    </IonPage>
  );
}
