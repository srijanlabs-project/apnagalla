import { IonButton, IonCheckbox, IonContent, IonHeader, IonModal, IonTitle, IonToolbar, useIonAlert, useIonRouter, useIonToast } from '@ionic/react';
import { addDaysISO, todayISO } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type ReactNode } from 'react';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import { openWhatsApp } from '../../lib/contact';
import { db, type Customer } from '../../lib/db';
import {
  DESK_COST,
  DESK_OWNER,
  allowedCards,
  busyHours,
  chequesCard,
  collectCard,
  deadStockCard,
  defaultLayout,
  deliveryCard,
  deskLayout,
  estimateCard,
  expiryCard,
  gstCard,
  jobsCard,
  lapsedCard,
  lowStockCard,
  monthSales,
  monthlyDueCard,
  saveDeskLayout,
  salesByDay,
  staffSalesToday,
  suppliersCard,
  topItems,
  type DeskCard,
  type DeskLayout,
} from '../../lib/desktopHome';
import { deliveriesFor } from '../../lib/deliveries';
import { dateIN, rupeesShort } from '../../lib/format';
import { appLanguage, t } from '../../lib/i18n';
import { reminderText, upiPayLink } from '../../lib/khata';
import { CAN_CREATE_INVOICES } from '../../lib/platform';
import { billRation } from '../../lib/ration';
import { putRecord } from '../../lib/repo';
import { todaySummary } from '../../lib/reports';
import { useSession } from '../../lib/session';
import { useDayEnd } from './Placeholders';
import WishesCard from '../../components/WishesCard';

const TITLES: Record<DeskCard, [() => string, () => string]> = {
  wishes: [() => t('Wishes today'), () => t('Birthdays and anniversaries (when wishes are on)')],
  collect: [() => t('Payments to collect'), () => t('Pending bills, overdue, reminders')],
  deliveries: [() => t('Deliveries, next 3 days'), () => t('Late, today, next two days')],
  estimates: [() => t('Estimates waiting for a reply'), () => t('Sent but not confirmed')],
  gst: [() => t('GST this month'), () => t('Returns due, GST to pay')],
  expiry: [() => t('Expiring in 30 days'), () => t('Batches about to expire')],
  dead: [() => t('Not selling (60+ days)'), () => t('Money stuck in stock')],
  lapsed: [() => t('Regulars who stopped coming'), () => t('No visit in 30 days')],
  monthly: [() => t('Monthly lists due this week'), () => t('Regular monthly orders')],
  recent: [() => t('Recent bills'), () => t('The last bills')],
  chart: [() => t('Sales, last 7 days'), () => t('Bar chart')],
  lowstock: [() => t('Low stock'), () => t('With daily sales rate')],
  suppliers: [() => t('To pay suppliers'), () => t('Bills due')],
  topitems: [() => t('Top items this week'), () => t('Best sellers')],
  cheques: [() => t('Cheques'), () => t('To deposit or clear')],
  jobs: [() => t('Repair and work jobs'), () => t('Ready, due today or late')],
  staff: [() => t('Staff sales today'), () => t('Owner only')],
  hours: [() => t('Busy hours (last 30 days)'), () => t('When the shop is busiest')],
  target: [() => t('Monthly sales target'), () => t('Owner only')],
};

function dayName(iso: string, today: string): string {
  if (iso === today) return t('Today, {date}', { date: dateIN(iso) });
  if (iso === addDaysISO(today, 1)) return t('Tomorrow, {date}', { date: dateIN(iso) });
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString(appLanguage() === 'en' ? 'en-IN' : appLanguage(), { weekday: 'short', day: 'numeric', month: 'short' });
  } catch {
    return dateIN(iso);
  }
}

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;

function Card({ title, link, onLink, children, className }: { title: string; link?: string; onLink?: () => void; children: ReactNode; className?: string }) {
  return (
    <section className={`dh-card${className ? ` ${className}` : ''}`}>
      <h3>
        <span>{title}</span>
        {link && (
          <button type="button" className="dh-link" onClick={onLink}>
            {link}
          </button>
        )}
      </h3>
      {children}
    </section>
  );
}

function Stat({ items }: { items: { label: string; value: string; danger?: boolean }[] }) {
  return (
    <div className="dh-stat">
      {items.map((s) => (
        <div key={s.label}>
          <small>{s.label}</small>
          <span className={s.danger ? 'dh-big text-danger' : 'dh-big'}>{s.value}</span>
        </div>
      ))}
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="dh-empty">{text}</p>;

/** Home on the desktop website: figures at the top, then cards the owner chooses (Customise Home). */
export default function DesktopHome() {
  const { me } = useSession();
  const { profile, actor, perms, isOwner, ledger, settings, upiIds } = useBusiness();
  const router = useIonRouter();
  const [toast] = useIonToast();
  const [alert] = useIonAlert();
  const [customise, setCustomise] = useState(false);
  const today = todayISO();
  const bid = actor.businessId;
  const seeCost = perms.seeCost;
  const seesMoney = isOwner || perms.access === 'readonly';
  const billsHere = CAN_CREATE_INVOICES && perms.access !== 'readonly' && perms.access !== 'warehouse';
  const dayEnd = useDayEnd(billsHere);

  const layout = useLiveQuery(() => deskLayout(actor.userId), [actor.userId]);
  const who = { isOwner, seeCost };
  const cards = layout ? allowedCards(layout, who).filter((k) => !layout.hidden.includes(k)) : [];
  const on = (k: DeskCard) => cards.includes(k);

  const sum = useLiveQuery(() => todaySummary(bid, seeCost, seesMoney && seeCost), [bid, seeCost, seesMoney, ledger]);
  const month = useLiveQuery(() => monthSales(bid, today), [bid, today, ledger]);
  const collect = useLiveQuery(() => (on('collect') ? collectCard(bid, today) : null), [bid, today, ledger, on('collect')]);
  const deliveries = useLiveQuery(async () => (on('deliveries') ? deliveryCard(await deliveriesFor(actor, today), today) : null), [actor, today, on('deliveries')]);
  const estimates = useLiveQuery(() => (on('estimates') ? estimateCard(bid, today) : null), [bid, today, on('estimates')]);
  const gst = useLiveQuery(() => (on('gst') && profile.taxIdValue ? gstCard(bid, today) : null), [bid, today, profile.taxIdValue, ledger, on('gst')]);
  const expiry = useLiveQuery(() => (on('expiry') ? expiryCard(bid, today) : null), [bid, today, on('expiry')]);
  const dead = useLiveQuery(() => (on('dead') ? deadStockCard(bid, today) : null), [bid, today, on('dead')]);
  const lapsed = useLiveQuery(() => (on('lapsed') ? lapsedCard(bid, today) : null), [bid, today, on('lapsed')]);
  const monthly = useLiveQuery(() => (on('monthly') ? monthlyDueCard(bid, today) : null), [bid, today, on('monthly')]);
  const recent = useLiveQuery(
    async () => (on('recent') ? await db.invoices.where('[businessId+date]').between([bid, ''], [bid, '￿']).reverse().filter((i) => !i.deleted && i.status !== 'draft').limit(6).toArray() : null),
    [bid, on('recent')],
  );
  const chart = useLiveQuery(() => (on('chart') ? salesByDay(bid, 7, today) : null), [bid, today, ledger, on('chart')]);
  const low = useLiveQuery(() => (on('lowstock') ? lowStockCard(bid) : null), [bid, on('lowstock')]);
  const suppliers = useLiveQuery(() => (on('suppliers') ? suppliersCard(bid, today) : null), [bid, today, on('suppliers')]);
  const top = useLiveQuery(() => (on('topitems') ? topItems(bid, 7, today) : null), [bid, today, on('topitems')]);
  const cheq = useLiveQuery(() => (on('cheques') ? chequesCard(bid) : null), [bid, ledger, on('cheques')]);
  const jobs = useLiveQuery(() => (on('jobs') ? jobsCard(bid, today) : null), [bid, today, on('jobs')]);
  const staff = useLiveQuery(() => (on('staff') ? staffSalesToday(bid, today) : null), [bid, today, on('staff')]);
  const hours = useLiveQuery(() => (on('hours') ? busyHours(bid, today) : null), [bid, today, on('hours')]);

  async function remind(customerId: string | null, pending: number) {
    const c = customerId ? await db.customers.get(customerId) : undefined;
    if (!c?.phone) {
      void toast({ message: t('No mobile number saved for this customer.'), duration: 2000 });
      return;
    }
    const upi = upiIds.find((u) => u.isDefault) ?? upiIds[0];
    openWhatsApp(c.phone, reminderText(profile.name, c, pending, upi ? upiPayLink(upi, pending, profile.name) : undefined));
  }

  function hello(c: Customer) {
    if (!c.phone) {
      void toast({ message: t('No mobile number saved for this customer.'), duration: 2000 });
      return;
    }
    openWhatsApp(c.phone, t('Namaste {name}, we have not seen you at {store} for a while. Hope all is well! New stock has arrived.', { name: c.name, store: profile.name }));
  }

  function sendList(c: Customer) {
    if (!c.phone) {
      void toast({ message: t('No mobile number saved for this customer.'), duration: 2000 });
      return;
    }
    const lines = (c.monthlyList ?? []).map((l) => `• ${l.name} – ${l.qty} ${l.unit}`);
    openWhatsApp(c.phone, [t('Namaste {name}, your monthly list at {store}:', { name: c.name, store: profile.name }), ...lines, t('Reply to change anything. We will keep it ready.')].join('\n'));
  }

  async function makeBill(c: Customer) {
    const inv = await billRation(actor, c);
    router.push(`/tabs/invoices/${inv.id}/edit`);
  }

  function setTarget() {
    void alert({
      header: t('Monthly sales target'),
      inputs: [{ name: 'amount', type: 'number', placeholder: '₹', value: settings.monthTarget ? String(settings.monthTarget / 100) : '' }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Save'),
          handler: (v: { amount: string }) => {
            const n = Math.round(Number(v.amount) * 100);
            void putRecord('settings', actor, { ...settings, monthTarget: n > 0 ? n : undefined });
          },
        },
      ],
    });
  }

  const go = (href: string) => router.push(href);
  const growth = month && month.before > 0 ? Math.round(((month.now - month.before) / month.before) * 100) : null;
  const target = settings.monthTarget ?? Object.values(settings.staffTargets ?? {}).reduce((a, s) => a + s.target, 0);
  const dim = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate();
  const daysLeftInMonth = dim - Number(today.slice(8, 10)) + 1;

  function body(k: DeskCard): ReactNode {
    const [title] = TITLES[k];
    switch (k) {
      case 'wishes':
        return <WishesCard key={k} desk />;
      case 'collect':
        return (
          collect && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/to-collect')}>
              <Stat items={[{ label: t('Pending'), value: rupeesShort(collect.pending) }, { label: t('Bills'), value: String(collect.bills) }, { label: t('Overdue'), value: rupeesShort(collect.overdue), danger: collect.overdue > 0 }]} />
              <div className="dh-sub">{t('Overdue {a} · Due this week {b} · Not due yet {c}', { a: collect.overdueBills, b: collect.dueThisWeek, c: collect.notDue })}</div>
              {collect.pending > 0 && (
                <div className="dh-bar">
                  <i className="danger" style={{ width: `${Math.round((collect.overdue / collect.pending) * 100)}%` }} />
                </div>
              )}
              {collect.rows.length === 0 ? (
                <Empty text={t('Nobody owes the store anything.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {collect.rows.slice(0, 5).map((r, i) => (
                      <tr key={r.customerId ?? i} className="dh-row" onClick={() => r.customerId && go(`/tabs/customers/${r.customerId}`)}>
                        <td>
                          <b>{r.name || t('Walk-in')}</b>
                          <span className="dh-sub">
                            {r.overdue > 0 ? t('{n} bills · oldest {d} days', { n: r.bills, d: r.oldestDays }) : r.nextDue ? t('due {date}', { date: dateIN(r.nextDue) }) : t('{n} bills', { n: r.bills })}
                          </span>
                        </td>
                        <td className={r.overdue > 0 ? 'r text-danger' : 'r'}>{rupeesShort(r.pending)}</td>
                        <td className="r">
                          {r.customerId && (
                            <button type="button" className="dh-link" onClick={(e) => { e.stopPropagation(); void remind(r.customerId, r.pending); }}>
                              {t('Remind')}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {collect.overdueBills > 0 && (
                <IonButton expand="block" fill="outline" size="small" className="dh-btn" routerLink="/tabs/customers/reminders">
                  {t('Send reminders to all overdue')}
                </IonButton>
              )}
            </Card>
          )
        );
      case 'deliveries':
        return (
          deliveries && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/deliveries')}>
              <Stat items={[{ label: t('Orders'), value: String(deliveries.count) }, { label: t('Value'), value: rupeesShort(deliveries.value) }, { label: t('Late'), value: String(deliveries.late), danger: deliveries.late > 0 }]} />
              {deliveries.count === 0 ? (
                <Empty text={t('Nothing to deliver in the next 3 days.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {deliveries.groups.map((g) => [
                      <tr key={`h-${g.key}`}>
                        <td colSpan={3} className={g.key === 'late' ? 'dh-day text-danger' : 'dh-day'}>
                          {g.key === 'late' ? t('Late') : dayName(g.key, today)}
                        </td>
                      </tr>,
                      ...g.rows.map((r) => (
                        <tr key={r.id} className="dh-row" onClick={() => go(`/tabs/${r.kind === 'invoice' ? 'invoices' : 'estimates'}/${r.id}`)}>
                          <td>
                            <b>{[r.number, r.name].filter(Boolean).join(' · ')}</b>
                            <span className="dh-sub">
                              {t('{n} items', { n: r.items })}
                              {r.assignee ? ` · ${r.assignee}` : ''}
                              {g.key === 'late' ? ` · ${t('was due {date}', { date: dateIN(r.date) })}` : ''}
                            </span>
                          </td>
                          <td className="r">{rupeesShort(r.value)}</td>
                        </tr>
                      )),
                    ])}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'estimates':
        return (
          estimates && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/estimates')}>
              <Stat items={[{ label: t('Sent, not confirmed'), value: String(estimates.count) }, { label: t('Value'), value: rupeesShort(estimates.value) }]} />
              {estimates.monthMade > 0 && (
                <div className="dh-sub">
                  {t('Turned into orders this month: {won} of {made} ({pct}%)', { won: estimates.monthWon, made: estimates.monthMade, pct: Math.round((estimates.monthWon / estimates.monthMade) * 100) })}
                </div>
              )}
              {estimates.rows.length === 0 ? (
                <Empty text={t('No estimate is waiting for a reply.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {estimates.rows.slice(0, 5).map((r) => (
                      <tr key={r.id} className="dh-row" onClick={() => go(`/tabs/estimates/${r.id}`)}>
                        <td>
                          <b>{[r.number, r.name].filter(Boolean).join(' · ')}</b>
                          <span className="dh-sub">{t('made {date} · {n} days waiting', { date: dateIN(r.date), n: r.days })}</span>
                        </td>
                        <td className="r">{rupeesShort(r.value)}</td>
                        <td className="r">
                          <span className="dh-link">{r.days >= 3 ? t('Follow up') : t('Open')}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'gst':
        if (!profile.taxIdValue)
          return (
            <Card key={k} title={title()}>
              <Empty text={t('Add your GSTIN in More → Business profile to see GST here.')} />
            </Card>
          );
        return (
          gst && (
            <Card key={k} title={title()} link={t('GST reports')} onLink={() => go('/tabs/reports/gstr3b')}>
              <Stat items={[{ label: t('GST on sales'), value: rupeesShort(gst.onSales) }, { label: t('GST on purchases'), value: rupeesShort(gst.onPurchases) }]} />
              <div className="dh-sub">
                {t('To pay so far: {amount} (sales GST minus purchase GST)', { amount: rupeesShort(gst.toPay) })}
              </div>
              <table className="dh-mini">
                <tbody>
                  {gst.returns.map((r) => (
                    <tr key={r.name} className="dh-row" onClick={() => go(r.name === 'GSTR-1' ? '/tabs/reports/gstr1' : '/tabs/reports/gstr3b')}>
                      <td>
                        <b>{r.name}</b>
                        <span className="dh-sub">{t('for {month} · {n} days left', { month: dateIN(`${r.forMonth}-01`).replace(/^\d+\s*/, ''), n: r.daysLeft })}</span>
                      </td>
                      <td className="r">{dateIN(r.due)}</td>
                      <td className="r">
                        <span className="dh-link">{t('Prepare')}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )
        );
      case 'expiry':
        return (
          expiry && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/reports/expiry')}>
              <Stat items={[{ label: t('Batches'), value: String(expiry.length) }]} />
              {expiry.length === 0 ? (
                <Empty text={t('Nothing expires in the next 30 days.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {expiry.slice(0, 5).map((b) => (
                      <tr key={`${b.name}-${b.batch}`}>
                        <td>
                          <b>{b.name}</b>
                          <span className="dh-sub">{t('batch {batch} · {qty} left', { batch: b.batch || '—', qty: b.qty })}</span>
                        </td>
                        <td className={b.days <= 7 ? 'r text-danger' : 'r'}>{b.days <= 0 ? t('expired') : t('in {n} days', { n: b.days })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'dead':
        return (
          dead && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/reports/slow')}>
              <Stat items={[{ label: t('Items'), value: String(dead.count) }, { label: t('Money stuck'), value: rupeesShort(dead.value) }]} />
              {dead.count === 0 ? (
                <Empty text={t('Everything on the shelf sold in the last 60 days.')} />
              ) : (
                <>
                  <table className="dh-mini">
                    <tbody>
                      {dead.rows.slice(0, 4).map((r) => (
                        <tr key={r.id} className="dh-row" onClick={() => go(`/tabs/items/${r.id}`)}>
                          <td>
                            <b>{r.name}</b>
                            <span className="dh-sub">{r.days == null ? t('never sold · {qty} left', { qty: r.qty }) : t('last sold {n} days ago · {qty} left', { n: r.days, qty: r.qty })}</span>
                          </td>
                          <td className="r">{rupeesShort(r.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="dh-sub">{t('Put these on offer, or stop buying them.')}</div>
                </>
              )}
            </Card>
          )
        );
      case 'lapsed':
        return (
          lapsed && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/customers')}>
              <div className="dh-sub">{t('Used to buy every week or two; nothing in the last 30 days.')}</div>
              {lapsed.length === 0 ? (
                <Empty text={t('All your regulars are still coming.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {lapsed.slice(0, 5).map((r) => (
                      <tr key={r.customer.id} className="dh-row" onClick={() => go(`/tabs/customers/${r.customer.id}`)}>
                        <td>
                          <b>{r.customer.name}</b>
                          <span className="dh-sub">{t('usually every {n} days · last {date}', { n: r.every, date: dateIN(r.last) })}</span>
                        </td>
                        <td className="r">{t('{amount} a month', { amount: rupeesShort(r.perMonth) })}</td>
                        <td className="r">
                          {r.customer.phone && (
                            <button type="button" className="dh-link" onClick={(e) => { e.stopPropagation(); hello(r.customer); }}>
                              WhatsApp
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'monthly':
        return (
          monthly && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/customers')}>
              <div className="dh-sub">{t('Ask before they order somewhere else.')}</div>
              {monthly.length === 0 ? (
                <Empty text={t('No monthly list is due this week.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {monthly.slice(0, 5).map((r) => (
                      <tr key={r.customer.id}>
                        <td>
                          <b>{r.customer.name}</b>
                          <span className="dh-sub">{t('{n} items · due {date}', { n: r.items, date: dateIN(r.due) })}</span>
                        </td>
                        <td className="r">
                          {r.customer.phone && (
                            <button type="button" className="dh-link" onClick={() => sendList(r.customer)}>
                              {t('Send list')}
                            </button>
                          )}
                          {billsHere && (
                            <>
                              {' · '}
                              <button type="button" className="dh-link" onClick={() => void makeBill(r.customer)}>
                                {t('Make bill')}
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'recent':
        return (
          recent && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/invoices')} className="dh-span2">
              {recent.length === 0 ? (
                <Empty text={t('No bills yet.')} />
              ) : (
                <table className="dh-table">
                  <thead>
                    <tr>
                      <th>{t('No.')}</th>
                      <th>{t('Date')}</th>
                      <th>{t('Customer')}</th>
                      <th className="r">{t('Amount')}</th>
                      <th>{t('Status')}</th>
                      <th>{t('By')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((inv) => {
                      return (
                        <tr key={inv.id} className="dh-row" onClick={() => go(`/tabs/invoices/${inv.id}`)}>
                          <td>{inv.number}</td>
                          <td>{inv.date === today ? new Date(inv.createdAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : dateIN(inv.date)}</td>
                          <td>{inv.billTo?.name || t('Walk-in')}</td>
                          <td className="r">{rupeesShort(inv.totals.grandTotal)}</td>
                          <td>
                            <BillPill id={inv.id} cancelled={inv.status === 'cancelled'} total={inv.totals.grandTotal} />
                          </td>
                          <td>{inv.history.find((h) => h.byName)?.byName ?? ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'chart': {
        if (!chart) return null;
        const max = Math.max(1, ...chart.map((d) => d.total));
        return (
          <Card key={k} title={`${title()} · ${rupeesShort(chart.reduce((a, d) => a + d.total, 0))}`}>
            <div className="dh-bars">
              {chart.map((d) => (
                <div key={d.date} title={`${dateIN(d.date)} · ${rupeesShort(d.total)}`}>
                  <i style={{ height: `${Math.max(2, Math.round((d.total / max) * 100))}%` }} />
                  <span>{d.date === today ? t('Today') : new Date(`${d.date}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })}</span>
                </div>
              ))}
            </div>
          </Card>
        );
      }
      case 'lowstock':
        return (
          low && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/items/low-stock')}>
              {low.length === 0 ? (
                <Empty text={t('Nothing is low on stock.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {low.slice(0, 5).map((r) => (
                      <tr key={r.id} className="dh-row" onClick={() => go('/tabs/items/low-stock')}>
                        <td>
                          <b>{r.name}</b>
                          <span className="dh-sub">{r.perDay > 0 ? t('sells ~{n} a day', { n: r.perDay >= 10 ? Math.round(r.perDay) : Math.round(r.perDay * 10) / 10 }) : t('not selling lately')}</span>
                        </td>
                        <td className="r text-danger">{t('{qty} left', { qty: `${r.qty} ${r.unit}` })}</td>
                        <td className="r">
                          <span className="dh-link">{t('Reorder')}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'suppliers':
        return (
          suppliers && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/reports/supplierDues')}>
              <Stat items={[{ label: t('Due'), value: rupeesShort(suppliers.due) }, { label: t('This week'), value: rupeesShort(suppliers.thisWeek) }]} />
              {suppliers.rows.length === 0 ? (
                <Empty text={t('No supplier bill is due.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {suppliers.rows.slice(0, 4).map((d) => (
                      <tr key={d.purchase.id} className="dh-row" onClick={() => go(`/tabs/purchases/${d.purchase.id}`)}>
                        <td>
                          <b>{d.supplierName}</b>
                          <span className="dh-sub">{t('bill {no} · due {date}', { no: d.purchase.supplierBillNo || '—', date: dateIN(d.dueDate) })}</span>
                        </td>
                        <td className={d.daysLate > 0 ? 'r text-danger' : 'r'}>{rupeesShort(d.unpaid)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'topitems': {
        if (!top) return null;
        const max = Math.max(1, ...top.map((x) => x.amount));
        return (
          <Card key={k} title={title()}>
            {top.length === 0 ? (
              <Empty text={t('No sales this week yet.')} />
            ) : (
              <table className="dh-mini">
                <tbody>
                  {top.map((x) => (
                    <tr key={x.name}>
                      <td>
                        {x.name}
                        <div className="dh-bar">
                          <i style={{ width: `${Math.round((x.amount / max) * 100)}%` }} />
                        </div>
                      </td>
                      <td className="r">{rupeesShort(x.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        );
      }
      case 'cheques':
        return (
          cheq && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/cheques')}>
              {cheq.length === 0 ? (
                <Empty text={t('No cheque is waiting.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {cheq.slice(0, 4).map((g) => (
                      <tr key={g.key} className="dh-row" onClick={() => go('/tabs/cheques')}>
                        <td>
                          <b>{g.name || t('Cheque')}</b>
                          <span className="dh-sub">{t('cheque {no} · {date}', { no: g.number || '—', date: dateIN(g.date) })}</span>
                        </td>
                        <td className="r">{rupeesShort(g.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'jobs':
        return (
          jobs && (
            <Card key={k} title={title()} link={t('See all')} onLink={() => go('/tabs/jobs')}>
              {jobs.length === 0 ? (
                <Empty text={t('No job is ready or due.')} />
              ) : (
                <table className="dh-mini">
                  <tbody>
                    {jobs.slice(0, 4).map((j) => (
                      <tr key={j.id} className="dh-row" onClick={() => go(`/tabs/jobs/${j.id}`)}>
                        <td>
                          <b>{[j.number, j.title].filter(Boolean).join(' · ')}</b>
                          <span className="dh-sub">
                            {j.stage === 'ready' || j.stage === 'repaired' ? t('Ready to hand over') : j.due && j.due < today ? t('late · was due {date}', { date: dateIN(j.due) }) : t('due today')}
                          </span>
                        </td>
                        <td className="r">{rupeesShort(j.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          )
        );
      case 'staff': {
        if (!staff) return null;
        const max = Math.max(1, ...staff.map((s) => s.amount));
        return (
          <Card key={k} title={title()}>
            {staff.length === 0 ? (
              <Empty text={t('No bills today yet.')} />
            ) : (
              <table className="dh-mini">
                <tbody>
                  {staff.map((s) => (
                    <tr key={s.name}>
                      <td>
                        {s.name}
                        <div className="dh-bar">
                          <i style={{ width: `${Math.round((s.amount / max) * 100)}%` }} />
                        </div>
                      </td>
                      <td className="r">{t('{n} bills', { n: s.bills })}</td>
                      <td className="r">{rupeesShort(s.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        );
      }
      case 'hours': {
        if (!hours) return null;
        const open = hours.map((n, h) => ({ n, h })).filter((_x, i, all) => i >= all.findIndex((y) => y.n > 0) && i <= all.length - 1 - [...all].reverse().findIndex((y) => y.n > 0));
        const max = Math.max(1, ...hours);
        const busiest = open.length ? open.reduce((a, b) => (b.n > a.n ? b : a)) : null;
        return (
          <Card key={k} title={title()}>
            {!busiest ? (
              <Empty text={t('No bills in the last 30 days.')} />
            ) : (
              <>
                <div className="dh-bars small">
                  {open.map((x) => (
                    <div key={x.h} title={t('{n} bills', { n: x.n })}>
                      <i style={{ height: `${Math.max(2, Math.round((x.n / max) * 100))}%` }} />
                      <span>{x.h % 2 === 0 ? hourLabel(x.h) : ''}</span>
                    </div>
                  ))}
                </div>
                <div className="dh-sub">{t('Busiest: {from}–{to}', { from: hourLabel(busiest.h), to: hourLabel((busiest.h + 1) % 24) })}</div>
              </>
            )}
          </Card>
        );
      }
      case 'target': {
        const sold = month?.now ?? 0;
        const pct = target > 0 ? Math.min(100, Math.round((sold / target) * 100)) : 0;
        const perDay = target > sold ? Math.ceil((target - sold) / daysLeftInMonth) : 0;
        return (
          <Card key={k} title={title()} link={t('Change')} onLink={setTarget}>
            {target > 0 ? (
              <>
                <Stat items={[{ label: t('Sold'), value: rupeesShort(sold) }, { label: t('Target'), value: rupeesShort(target) }]} />
                <div className="dh-bar tall">
                  <i style={{ width: `${pct}%` }} />
                </div>
                <div className="dh-sub">
                  {perDay > 0 ? t('{pct}% done, {n} days left. About {amount} a day reaches it.', { pct, n: daysLeftInMonth, amount: rupeesShort(perDay) }) : t('Target reached. Well done!')}
                </div>
              </>
            ) : (
              <IonButton fill="outline" size="small" onClick={setTarget}>
                {t('Set a target')}
              </IonButton>
            )}
          </Card>
        );
      }
    }
  }

  return (
    <PageShell
      title={t('Home')}
      contentClass="desk-wide"
      headerEnd={
        <>
          {billsHere && (
            <IonButton fill="outline" className="head-btn" routerLink="/tabs/invoices/new">
              {t('New invoice')}
            </IonButton>
          )}
          <IonButton fill="outline" className="head-btn" routerLink="/tabs/estimates/new">
            {t('New estimate')}
          </IonButton>
          <IonButton fill="outline" className="head-btn" routerLink="/tabs/expenses?add=1">
            {t('New expense')}
          </IonButton>
          <IonButton fill="outline" className="head-btn" onClick={() => setCustomise(true)}>
            {t('Customise Home')}
          </IonButton>
        </>
      }
    >
      {dayEnd && (
        <div className={dayEnd.block ? 'dh-banner block' : 'dh-banner'}>
          <span>
            <b>{dayEnd.open ? (dayEnd.block ? t('Counter is closed') : t('Counter not opened yet')) : dayEnd.remind || dayEnd.block ? t('Counter not closed for {date}', { date: dateIN(dayEnd.date) }) : t('Closing time')}</b>{' '}
            {dayEnd.open ? t('Count the cash in the counter.') : t('Count the cash and close it.')}
          </span>
          <IonButton size="small" routerLink={`/tabs/cash-book?date=${dayEnd.date}`}>
            {dayEnd.open ? t('Counter Open') : t('Counter Close')}
          </IonButton>
        </div>
      )}

      {sum && (
        <div className="dh-kpis">
          <div className="dh-kpi">
            <small>{t('Today’s sales · {n} bills', { n: sum.bills })}</small>
            <b>{rupeesShort(sum.sales)}</b>
            <em>{t('Cash {cash} · UPI {upi} · Credit {credit}', { cash: rupeesShort(sum.cash), upi: rupeesShort(sum.upi), credit: rupeesShort(sum.credit) })}</em>
          </div>
          <div className="dh-kpi">
            <small>{t('Cash in drawer')}</small>
            <b>{rupeesShort(sum.cashInDrawer)}</b>
            {sum.bank != null && <em>{t('Bank {amount}', { amount: rupeesShort(sum.bank) })}</em>}
          </div>
          <div className="dh-kpi">
            <small>{t('This month’s sales')}</small>
            <b>{rupeesShort(month?.now ?? 0)}</b>
            {growth != null && <em className={growth < 0 ? 'text-danger' : undefined}>{growth >= 0 ? t('↑ {pct}% vs last month so far', { pct: growth }) : t('↓ {pct}% vs last month so far', { pct: -growth })}</em>}
          </div>
          {sum.monthProfit != null ? (
            <div className="dh-kpi">
              <small>{t('Profit this month')}</small>
              <b>{rupeesShort(sum.monthProfit)}</b>
              {sum.monthExpenses != null && <em>{t('Expenses {amount}', { amount: rupeesShort(sum.monthExpenses) })}</em>}
            </div>
          ) : (
            <div className="dh-kpi">
              <small>{t('To collect (all customers)')}</small>
              <b>{rupeesShort(sum.receivable)}</b>
            </div>
          )}
        </div>
      )}

      <div className="dh-grid">{cards.map((k) => body(k))}</div>

      <div className="dh-foot">
        <img src="/icon-180.png" alt="" /> ApnaGalla · {me?.user.name ?? ''}
      </div>

      <CustomiseHome open={customise} onClose={() => setCustomise(false)} layout={layout ?? defaultLayout()} who={who} userId={actor.userId} />
    </PageShell>
  );
}

/** Paid / part paid / unpaid / cancelled, from the live payments. */
function BillPill({ id, cancelled, total }: { id: string; cancelled: boolean; total: number }) {
  const { ledger } = useBusiness();
  if (cancelled) return <span className="dh-pill grey">{t('Cancelled')}</span>;
  const entries = ledger.get(id)?.entries ?? [];
  const paid = entries.filter((e) => !e.voidedAt).reduce((a, e) => a + (e.kind === 'refund' ? -e.amount : e.amount), 0);
  if (paid >= total) {
    const modes = [...new Set(entries.filter((e) => !e.voidedAt && e.kind === 'payment').map((e) => e.mode))];
    return <span className="dh-pill">{modes.length === 1 ? modeName(modes[0]) : t('Paid')}</span>;
  }
  return <span className="dh-pill due">{paid > 0 ? t('Part paid') : t('Credit')}</span>;
}

function modeName(m: string): string {
  return ({ cash: t('Cash'), upi: 'UPI', bank: t('Bank'), cheque: t('Cheque'), card: t('Card') } as Record<string, string>)[m] ?? t('Paid');
}

function CustomiseHome({ open, onClose, layout, who, userId }: { open: boolean; onClose: () => void; layout: DeskLayout; who: { isOwner: boolean; seeCost: boolean }; userId: string }) {
  const allowed = allowedCards(layout, who);
  const shown = allowed.filter((k) => !layout.hidden.includes(k));
  const more = allowed.filter((k) => layout.hidden.includes(k));
  const locked = layout.order.filter((k) => !allowed.includes(k));

  const save = (next: DeskLayout) => void saveDeskLayout(userId, next);
  const toggle = (k: DeskCard, on: boolean) => save({ ...layout, hidden: on ? layout.hidden.filter((x) => x !== k) : [...layout.hidden, k] });
  const move = (k: DeskCard, by: -1 | 1) => {
    const list = shown;
    const i = list.indexOf(k);
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    const a = layout.order.indexOf(list[i]);
    const b = layout.order.indexOf(list[j]);
    const order = [...layout.order];
    [order[a], order[b]] = [order[b], order[a]];
    save({ ...layout, order });
  };

  const row = (k: DeskCard, on: boolean, i?: number) => {
    const [title, note] = TITLES[k];
    return (
      <div key={k} className="dh-opt">
        {on && (
          <span className="dh-move">
            <button type="button" aria-label={t('Move up')} disabled={i === 0} onClick={() => move(k, -1)}>
              ↑
            </button>
            <button type="button" aria-label={t('Move down')} disabled={i === shown.length - 1} onClick={() => move(k, 1)}>
              ↓
            </button>
          </span>
        )}
        <span className="dh-opt-text">
          <b>{title()}</b>
          <small>
            {note()}
            {DESK_COST.includes(k) ? ` · ${t('hidden from staff without cost access')}` : ''}
          </small>
        </span>
        <IonCheckbox checked={on} onIonChange={(e) => toggle(k, e.detail.checked)} aria-label={title()} />
      </div>
    );
  };

  return (
    <IonModal isOpen={open} onDidDismiss={onClose} className="wide-modal dh-modal">
      <IonHeader>
        <IonToolbar>
          <IonTitle>{t('Customise Home')}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <p className="dh-sub">{t('Tick the cards to show and use the arrows to change the order. Saved for this login on this computer.')}</p>
        <div className="dh-grp">{t('Shown now')}</div>
        {shown.map((k, i) => row(k, true, i))}
        {more.length > 0 && <div className="dh-grp">{t('More cards you can add')}</div>}
        {more.map((k) => row(k, false))}
        {locked.length > 0 && (
          <p className="dh-sub">
            {t('Not available for this login: {list}.', {
              list: locked
                .map((k) => TITLES[k][0]())
                .join(', '),
            })}{' '}
            {locked.some((k) => DESK_OWNER.includes(k)) ? t('Some cards are for the owner only.') : ''}
          </p>
        )}
        <div className="dh-actions">
          <IonButton fill="outline" onClick={() => save(defaultLayout())}>
            {t('Reset to default')}
          </IonButton>
          <IonButton onClick={onClose}>{t('Done')}</IonButton>
        </div>
      </IonContent>
    </IonModal>
  );
}
