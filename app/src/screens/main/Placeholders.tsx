import PlanBanner from '../../components/PlanBanner';
import DemoCard from '../../components/DemoCard';
import RepeatBillsCard from '../../components/RepeatBillsCard';
import WishesCard from '../../components/WishesCard';
import QuickStartCard from '../../components/QuickStartCard';
import { addDaysISO, todayISO } from '@invoice/shared';
import { IonButton, IonCard, IonCardContent, IonCardHeader, IonCardSubtitle, IonCardTitle, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonRouterLink, useIonRouter } from '@ionic/react';
import { ChooseProductListCard } from '../settings/ProductListScreen';
import { useLiveQuery } from 'dexie-react-hooks';
import { billingBlocked, closingDue, dayToClose, openingBlocked, openingDue } from '../../lib/dayEnd';
import { arrowForward, carOutline, cartOutline, chevronForward, clipboardOutline, documentTextOutline, lockClosedOutline, timeOutline, walletOutline } from 'ionicons/icons';
import StoreMark from '../../components/StoreMark';
import { useHomeCards, type HomeCard } from '../../lib/homeCards';
import PageShell from '../../components/PageShell';
import StatusBadge from '../../components/StatusBadge';
import { useBusiness } from '../../lib/business';
import { db } from '../../lib/db';
import { dateIN, rupees, rupeesShort } from '../../lib/format';
import { todaySummary } from '../../lib/reports';
import { deliveriesFor, markDelivered } from '../../lib/deliveries';
import { appLanguage, t } from '../../lib/i18n';
import { CAN_CREATE_INVOICES, webInvoiceNote } from '../../lib/platform';
import { useSession } from '../../lib/session';

/** "Fri, 4 Dec" in the app's language (the line under the store name); "4 Dec" without the weekday. */
function dayLine(iso: string, weekday = true): string {
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString(appLanguage() === 'en' ? 'en-IN' : appLanguage(), { ...(weekday ? { weekday: 'short' as const } : {}), day: 'numeric', month: 'short' });
  } catch {
    return dateIN(iso);
  }
}

export type DayEndNote = { date: string; block: boolean; open?: true; remind?: true } | null;

/** Day-end: a past day still open blocks billing; after closing time, a reminder for today. */
export function useDayEnd(billsHere: boolean): DayEndNote | undefined {
  const { actor, settings, ledger } = useBusiness();
  return useLiveQuery(async (): Promise<DayEndNote> => {
    if (!billsHere) return null;
    const blocked = await billingBlocked(actor.businessId, settings);
    if (blocked) return { date: blocked.date, block: true };
    if (await openingBlocked(actor.businessId, settings)) return { date: todayISO(), block: true, open: true };
    const pending = await dayToClose(actor.businessId, settings);
    if (pending) return { date: pending, block: false, remind: true };
    if (await closingDue(actor.businessId, settings)) return { date: todayISO(), block: false };
    return (await openingDue(actor.businessId, settings)) ? { date: todayISO(), block: false, open: true } : null;
  }, [actor.businessId, settings, ledger, billsHere]);
}

/** Home: quick actions, today at a glance, deliveries and recent invoices. */
export function HomeScreen() {
  const { me } = useSession();
  const { profile, actor } = useBusiness();
  const first = me?.user.name?.split(' ')[0];
  const router = useIonRouter();
  // Overdue, today and tomorrow (later ones only get the phone alert).
  const allDeliveries = useLiveQuery(() => deliveriesFor(actor), [actor]);
  const deliveries = allDeliveries?.filter((d) => d.when !== 'later');
  const urgent = allDeliveries?.filter((d) => d.doc.deliveryDate! <= addDaysISO(todayISO(), 2)).length ?? 0;
  const cards = useHomeCards();
  const on = (k: HomeCard) => !!cards?.has(k);
  const { perms, ledger, isOwner } = useBusiness();
  const canBuy = perms.seeCost;
  const seesMoney = isOwner || perms.access === 'readonly';
  const billsHere = CAN_CREATE_INVOICES && perms.access !== 'readonly' && perms.access !== 'warehouse';
  const onlineOrders = useLiveQuery(() => db.estimates.where('businessId').equals(actor.businessId).filter((e) => !!e.online && e.status === 'draft' && !e.deleted).count(), [actor.businessId]);
  const dayEnd = useDayEnd(billsHere);
  const today = useLiveQuery(() => todaySummary(actor.businessId, canBuy, seesMoney && canBuy), [actor.businessId, canBuy, seesMoney, ledger]);
  const recent = useLiveQuery(
    () =>
      db.invoices
        .where('[businessId+date]')
        .between([actor.businessId, ''], [actor.businessId, '￿'])
        .reverse()
        .filter((i) => !i.deleted)
        .limit(5)
        .toArray(),
    [actor.businessId],
  );

  const [step1Before, step1After] = t('Add your logo, address and tax ID in {link}.').split('{link}');
  const [step2Before, step2After] = t('Add bank / UPI details in {link} to get paid faster.').split('{link}');

  return (
    <PageShell
      title={profile.name}
      titleLink="/tabs/more/stores"
      avatar={<StoreMark className="page-avatar" logo={profile.logo} name={profile.name} />}
      subtitle={[dayLine(todayISO()), first].filter(Boolean).join(' · ')}
    >
      {dayEnd && (
        <IonRouterLink routerLink={`/tabs/cash-book?date=${dayEnd.date}`} className={dayEnd.block ? 'day-card block' : 'day-card'}>
          <span className="card-in">
          <span className="day-card-icon">
            <IonIcon icon={'open' in dayEnd ? lockClosedOutline : timeOutline} />
          </span>
          <span className="day-card-text">
            <strong>
              {'open' in dayEnd
                ? dayEnd.block
                  ? t('Counter is closed')
                  : t('Counter not opened yet')
                : 'remind' in dayEnd || dayEnd.block
                  ? t('Counter not closed for {date}', { date: dayLine(dayEnd.date, false).replace(/ /g, '\u00a0') })
                  : t('Closing time')}
            </strong>
            <small>
              {'open' in dayEnd
                ? dayEnd.block
                  ? t('Count the cash in the counter to start billing.')
                  : t('Count the cash in the counter.')
                : dayEnd.block
                  ? t('Close it to start billing today.')
                  : 'remind' in dayEnd
                    ? t('Count the cash and close it.')
                    : t('Count the cash and close today.')}
            </small>
          </span>
          </span>
          <span className="day-card-go">{'open' in dayEnd ? t('Counter Open') : t('Counter Close')}</span>
        </IonRouterLink>
      )}
      <div className="quick-actions">
        {CAN_CREATE_INVOICES && (
          <IonButton expand="block" routerLink="/tabs/sale" className="hero-sale">
            <IonIcon icon={cartOutline} slot="start" />
            <span className="hero-label">{t('New sale')}</span>
            <IonIcon icon={arrowForward} slot="end" />
          </IonButton>
        )}
        <div className="quick-tiles">
          {CAN_CREATE_INVOICES && (
            <IonButton fill="clear" routerLink="/tabs/invoices/new" className="tile">
              <span className="tile-in">
                <IonIcon icon={documentTextOutline} />
                {t('New invoice')}
              </span>
            </IonButton>
          )}
          <IonButton fill="clear" routerLink="/tabs/estimates/new" className="tile">
            <span className="tile-in">
              <IonIcon icon={clipboardOutline} />
              {t('New estimate')}
            </span>
          </IonButton>
          <IonButton fill="clear" routerLink="/tabs/expenses?add=1" className="tile">
            <span className="tile-in">
              <IonIcon icon={walletOutline} />
              {t('New expense')}
            </span>
          </IonButton>
        </div>
      </div>
      {!CAN_CREATE_INVOICES && <p className="section-note">{webInvoiceNote()}</p>}

      <DemoCard />
      <ChooseProductListCard />
      <QuickStartCard />
      <RepeatBillsCard />
      <WishesCard />
      {(onlineOrders ?? 0) > 0 && (
        <IonRouterLink routerLink="/tabs/estimates">
          <p className="day-end-banner">{t('{n} new online orders: open Estimates → New online orders', { n: onlineOrders ?? 0 })}</p>
        </IonRouterLink>
      )}
      <PlanBanner />
      {today && (
        <div className="dash-grid">
          {on('sales') && (
            <IonRouterLink routerLink="/tabs/reports/sales" className="dash-card sales-hero">
              <span className="sales-hero-head">
                <span>{t('Today’s sales')}</span>
                <span>{today.bills === 1 ? t('1 bill') : t('{count} bills', { count: today.bills })}</span>
              </span>
              <strong className="sales-hero-amount">{rupeesShort(today.sales)}</strong>
              {(on('received') || on('credit')) && (
                <span className="sales-hero-split">
                  {on('received') && (
                    <span>
                      <small>{t('Cash')}</small>
                      <b>{rupeesShort(today.cash)}</b>
                    </span>
                  )}
                  {on('received') && (
                    <span>
                      <small>{t('UPI')}</small>
                      <b>{rupeesShort(today.upi)}</b>
                    </span>
                  )}
                  {on('credit') && (
                    <span>
                      <small>{t('On credit')}</small>
                      <b>{rupeesShort(today.credit)}</b>
                    </span>
                  )}
                </span>
              )}
            </IonRouterLink>
          )}
          {on('cash') && (
            <IonRouterLink routerLink="/tabs/cash-book" className="dash-card">
              <span>{t('Cash in drawer')}</span>
              <strong>{rupeesShort(today.cashInDrawer)}</strong>
            </IonRouterLink>
          )}
          {on('received') && !on('sales') && (
            <IonRouterLink routerLink="/tabs/reports/collections" className="dash-card">
              <span>{t('Received today: cash / UPI')}</span>
              <strong>
                {rupeesShort(today.cash)} / {rupeesShort(today.upi)}
              </strong>
            </IonRouterLink>
          )}
          {on('credit') && !on('sales') && (
            <IonRouterLink routerLink="/tabs/reports/sales" className="dash-card">
              <span>{t('Given on credit today')}</span>
              <strong>{rupeesShort(today.credit)}</strong>
            </IonRouterLink>
          )}
          {on('collect') && (
            <IonRouterLink routerLink="/tabs/to-collect" className="dash-card">
              <span>{t('To collect (all customers)')}</span>
              <strong className={today.receivable > 0 ? 'text-danger' : undefined}>{rupeesShort(today.receivable)}</strong>
            </IonRouterLink>
          )}
          {on('deliveries') && (
            <IonRouterLink routerLink="/tabs/deliveries/urgent" className="dash-card row-card">
              <span className="card-in">
              <span className="row-card-icon">
                <IonIcon icon={carOutline} />
              </span>
              <span className="row-card-text">
                <b>{t('Urgent deliveries')}</b>
                <small>{t('Next 48 hours')}</small>
              </span>
              <strong className={urgent > 0 ? 'text-danger' : undefined}>{urgent}</strong>
              <IonIcon icon={chevronForward} className="row-card-chev" />
              </span>
            </IonRouterLink>
          )}
          {canBuy && on('payable') ? (
            <IonRouterLink routerLink="/tabs/reports/payables" className="dash-card">
              <span>{t('To pay suppliers')}</span>
              <strong>{rupeesShort(today.payable)}</strong>
            </IonRouterLink>
          ) : null}
          {on('bank') && today.bank != null && (
            <IonRouterLink routerLink="/tabs/bank" className="dash-card">
              <span>{t('In bank accounts')}</span>
              <strong className={today.bank < 0 ? 'text-danger' : undefined}>{rupeesShort(today.bank)}</strong>
            </IonRouterLink>
          )}
          {on('purchases') && today.monthPurchases != null && (
            <IonRouterLink routerLink="/tabs/purchases" className="dash-card">
              <span>{t('Purchases this month')}</span>
              <strong>{rupeesShort(today.monthPurchases)}</strong>
            </IonRouterLink>
          )}
          {on('stock') && today.stockValue != null && (
            <IonRouterLink routerLink="/tabs/reports/stock" className="dash-card">
              <span>{t('Stock value (at cost)')}</span>
              <strong>{rupeesShort(today.stockValue)}</strong>
            </IonRouterLink>
          )}
          {on('income') && !!today.monthOtherIncome && (
            <IonRouterLink routerLink="/tabs/income" className="dash-card">
              <span>{t('Other income this month')}</span>
              <strong>{rupeesShort(today.monthOtherIncome)}</strong>
            </IonRouterLink>
          )}
          {on('expenses') && today.monthExpenses != null && (
            <IonRouterLink routerLink="/tabs/expenses" className="dash-card">
              <span>{t('Expenses this month')}</span>
              <strong>{rupeesShort(today.monthExpenses)}</strong>
            </IonRouterLink>
          )}
          {on('profit') && today.monthProfit != null && (
            <IonRouterLink routerLink="/tabs/reports/pnl" className="dash-card">
              <span>{t('Profit this month')}</span>
              <strong className={today.monthProfit < 0 ? 'text-danger' : 'text-success'}>{rupeesShort(today.monthProfit)}</strong>
            </IonRouterLink>
          )}
          {on('lowStock') && today.lowStock > 0 && (
            <IonRouterLink routerLink="/tabs/items/low-stock" className="dash-card">
              <span>{t('Low on stock')}</span>
              <strong className="text-danger">{t('{count} items', { count: today.lowStock })}</strong>
            </IonRouterLink>
          )}
        </div>
      )}

      {deliveries && deliveries.length > 0 && (
        <IonList inset className="flush-list">
          <IonListHeader>
            <IonLabel>{t('Deliveries')}</IonLabel>
          </IonListHeader>
          {deliveries.map(({ kind, doc, when }) => (
            <IonItem key={doc.id} detail={false}>
              <IonLabel onClick={() => router.push(`/tabs/${kind === 'invoice' ? 'invoices' : 'estimates'}/${doc.id}`)}>
                <h2>{doc.billTo?.name ?? t('No customer')}</h2>
                <p>
                  <span className={when === 'overdue' ? 'text-danger' : undefined}>{when === 'overdue' ? t('Overdue · {date}', { date: dateIN(doc.deliveryDate!) }) : when === 'today' ? t('Today') : t('Tomorrow')}</span>
                  {doc.number ? ` · ${doc.number}` : ''}
                  {doc.deliveryAssignee ? ` · ${doc.deliveryAssignee.name}` : ''}
                </p>
              </IonLabel>
              <IonButton slot="end" size="small" fill="outline" color="success" onClick={() => void markDelivered(actor, kind, doc.id)}>
                {t('Mark delivered')}
              </IonButton>
            </IonItem>
          ))}
        </IonList>
      )}

      {recent && recent.length > 0 ? (
        <IonList inset className="flush-list">
          <IonListHeader>
            <IonLabel>{t('Recent invoices')}</IonLabel>
            <IonButton routerLink="/tabs/invoices">{t('See all')}</IonButton>
          </IonListHeader>
          {recent.map((inv) => (
            <IonItem key={inv.id} routerLink={`/tabs/invoices/${inv.id}`} detail={false}>
              <IonLabel>
                <h2>{inv.billTo?.name ?? t('No customer')}</h2>
                <p>
                  {inv.number || t('Draft')} · {dateIN(inv.date)}
                </p>
              </IonLabel>
              <div slot="end" className="list-end">
                <strong>{rupees(inv.totals.grandTotal)}</strong>
                <StatusBadge invoice={inv} />
              </div>
            </IonItem>
          ))}
        </IonList>
      ) : (
        <IonCard>
          <IonCardHeader>
            <IonCardSubtitle>{t('Get started')}</IonCardSubtitle>
            <IonCardTitle>{t('Set up in 3 steps')}</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <ol className="steps">
              <li>
                {step1Before}
                <IonRouterLink routerLink="/tabs/more/business">{t('Business profile')}</IonRouterLink>
                {step1After}
              </li>
              <li>
                {step2Before}
                <IonRouterLink routerLink="/tabs/more/payment">{t('Payment details')}</IonRouterLink>
                {step2After}
              </li>
              <li>{t('Create your first invoice and share it on WhatsApp.')}</li>
            </ol>
          </IonCardContent>
        </IonCard>
      )}
    </PageShell>
  );
}
