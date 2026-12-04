import { IonIcon, useIonRouter } from '@ionic/react';
import {
  addOutline,
  barChartOutline,
  busOutline,
  cartOutline,
  cashOutline,
  chevronDown,
  clipboardOutline,
  cubeOutline,
  documentTextOutline,
  homeOutline,
  peopleOutline,
  settingsOutline,
  sparklesOutline,
  walletOutline,
} from 'ionicons/icons';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useBusiness } from '../lib/business';
import { t } from '../lib/i18n';
import { CAN_CREATE_INVOICES } from '../lib/platform';
import { useSession } from '../lib/session';
import StoreMark from './StoreMark';
import SyncBadge from './SyncBadge';

interface Entry {
  label: string;
  icon: string;
  link: string;
  show?: boolean;
}

/** Is a typing field focused? Then keys like N and / are text, not shortcuts. */
function typing(e: KeyboardEvent): boolean {
  const el = (e.composedPath?.()[0] ?? e.target) as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** The website's left menu on a wide screen (it takes the place of the bottom tabs). */
export default function DesktopNav() {
  const { me } = useSession();
  const { profile, perms, isOwner } = useBusiness();
  const router = useIonRouter();
  const { pathname } = useLocation();
  const sells = CAN_CREATE_INVOICES && perms.access !== 'readonly' && perms.access !== 'warehouse';
  const stores = me?.memberships.length ?? 1;

  // N: new sale. /: the search box of the page in front.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      if ((e.key === 'n' || e.key === 'N') && sells) {
        e.preventDefault();
        router.push('/tabs/sale');
      } else if (e.key === '/') {
        const pages = Array.from(document.querySelectorAll('ion-router-outlet .ion-page:not(.ion-page-hidden)'));
        const bar = pages.at(-1)?.querySelector('ion-searchbar') as (HTMLElement & { setFocus?: () => Promise<void> }) | null | undefined;
        if (bar?.setFocus) {
          e.preventDefault();
          void bar.setFocus();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [router, sells]);

  const sections: { title?: string; entries: Entry[] }[] = [
    { entries: [{ label: t('Home'), icon: homeOutline, link: '/tabs/home' }] },
    {
      title: t('Sell'),
      entries: [
        { label: t('Invoices'), icon: documentTextOutline, link: '/tabs/invoices' },
        { label: t('Estimates, orders'), icon: clipboardOutline, link: '/tabs/estimates' },
        { label: t('Customers'), icon: peopleOutline, link: '/tabs/customers' },
      ],
    },
    {
      title: t('Stock and money'),
      entries: [
        { label: t('Items, stock'), icon: cubeOutline, link: '/tabs/items' },
        { label: t('Purchases'), icon: cartOutline, link: '/tabs/purchases', show: perms.seeCost },
        { label: t('Suppliers'), icon: busOutline, link: '/tabs/suppliers', show: perms.seeCost },
        { label: t('Expenses'), icon: walletOutline, link: '/tabs/expenses' },
        { label: t('Cash book'), icon: cashOutline, link: '/tabs/cash-book' },
        { label: t('Reports'), icon: barChartOutline, link: '/tabs/reports', show: perms.viewReports || isOwner },
      ],
    },
    {
      title: t('Account'),
      entries: [
        { label: t('AI credits'), icon: sparklesOutline, link: '/tabs/more/ai' },
        { label: t('More and settings'), icon: settingsOutline, link: '/tabs/more' },
      ],
    },
  ];

  // The longest matching link is the one lit (so /tabs/more/ai lights AI credits, not More).
  const all = sections.flatMap((s) => s.entries).filter((e) => e.show !== false);
  const lit = all.filter((e) => pathname === e.link || pathname.startsWith(`${e.link}/`)).sort((a, b) => b.link.length - a.link.length)[0]?.link;

  return (
    <nav className="desk-nav" aria-label={t('Menu')}>
      <div className="desk-brand">
        <img src="/icon-180.png" alt="" />
        ApnaGalla
      </div>
      <button type="button" className="desk-store" onClick={() => router.push('/tabs/more/stores')} title={stores > 1 ? t('Switch store') : t('Stores')}>
        <StoreMark className="desk-store-mark" logo={profile.logo} name={profile.name} />
        <span className="desk-store-text">
          <b>{profile.name}</b>
          <small>{me?.user.name ?? ''}</small>
        </span>
        <IonIcon icon={chevronDown} aria-hidden="true" />
      </button>
      {sells && (
        <button type="button" className="desk-newsale" onClick={() => router.push('/tabs/sale')}>
          <IonIcon icon={addOutline} aria-hidden="true" />
          {t('New sale')}
          <kbd>N</kbd>
        </button>
      )}
      {sections.map((s, i) => {
        const shown = s.entries.filter((e) => e.show !== false);
        if (!shown.length) return null;
        return (
          <div key={i} className="desk-sec">
            {s.title && <div className="desk-sec-title">{s.title}</div>}
            {shown.map((e) => (
              <a
                key={e.link}
                href={e.link}
                className={e.link === lit ? 'desk-item on' : 'desk-item'}
                aria-current={e.link === lit ? 'page' : undefined}
                onClick={(ev) => {
                  ev.preventDefault();
                  router.push(e.link, 'root', 'replace');
                }}
              >
                <IonIcon icon={e.icon} aria-hidden="true" />
                {e.label}
              </a>
            ))}
          </div>
        );
      })}
      <div className="desk-foot">
        <SyncBadge />
      </div>
    </nav>
  );
}
