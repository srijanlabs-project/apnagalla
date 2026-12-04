import { remindersDue } from '../../lib/reminders';
import { extraOn } from '../../lib/shopExtras';
import { customerFromContact, pickPhoneContact } from '../../lib/phoneContacts';
import { IonBadge, IonButton, IonChip, IonFab, IonIcon, IonItem, IonLabel, IonList, IonSearchbar, useIonRouter, useIonToast, useIonActionSheet } from '@ionic/react';
import { callPhone, openWhatsApp } from '../../lib/contact';
import { groupsIn } from '../../components/GroupField';
import { formatIndianMobile, todayISO } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { add, callOutline, chatbubbleOutline, downloadOutline, ellipsisHorizontal, notificationsOutline, peopleOutline, personAddOutline } from 'ionicons/icons';
import { useMemo, useState } from 'react';
import EmptyState from '../../components/EmptyState';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import { db } from '../../lib/db';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { receivables } from '../../lib/khata';

import { useDesktop } from '../../lib/desktop';

export default function CustomersScreen() {
  const desk = useDesktop();
  const [moreSheet] = useIonActionSheet();
  const { actor, ledger, isOwner } = useBusiness();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const [leads, setLeads] = useState(false);
  const [byDue, setByDue] = useState(false);
  const router = useIonRouter();
  const [toastC] = useIonToast();
  /** One contact from the phone's picker becomes a customer; without a picker, the .vcf import screen. */
  async function fromContacts() {
    try {
      const c = await pickPhoneContact(
        () =>
          new Promise<boolean>((resolve) =>
            void moreSheet({
              header: t('Pick a customer from your contacts'),
              subHeader: t('ApnaGalla opens your phone’s contact list so you can pick one person. Only the contact you pick is saved as a customer; nothing else is read or uploaded.'),
              buttons: [
                { text: t('Continue'), handler: () => resolve(true) },
                { text: t('Not now'), role: 'cancel', handler: () => resolve(false) },
              ],
              onDidDismiss: () => resolve(false),
            }),
          ),
      );
      if (!c) return;
      const { customer, existed } = await customerFromContact(actor, c);
      void toastC({ message: existed ? t('{name} is already a customer', { name: customer.name }) : t('{name} added as a customer', { name: customer.name }), duration: 2000, position: 'top', color: existed ? 'medium' : 'success' });
      router.push(`/tabs/customers/${customer.id}`);
    } catch (e) {
      if ((e as Error).message === 'no-picker') router.push('/tabs/customers/import-contacts');
      else void toastC({ message: (e as Error).message, duration: 3000, color: 'danger' });
    }
  }
  const { settings } = useBusiness();
  const dueCount = useLiveQuery(async () => (await remindersDue(actor.businessId, settings)).length, [actor.businessId, settings, ledger]);
  const customers = useLiveQuery(
    () =>
      db.customers
        .where('[businessId+name]')
        .between([actor.businessId, ''], [actor.businessId, '￿'])
        .filter((c) => !c.deleted)
        .toArray(),
    [actor.businessId],
  );
  // Khata balance: bills, returns, payments on bills and on account, opening balance.
  const owed = useLiveQuery(async () => new Map((await receivables(actor.businessId)).map((r) => [r.customer.id, r.balance])), [actor.businessId, ledger]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = customers ?? [];
    const shown = list.filter((c) => (leads ? c.stage === 'lead' : c.stage !== 'lead' && c.stage !== 'lost') && (!group || c.group === group) && (!s || c.name.toLowerCase().includes(s) || (c.phone ?? '').includes(s)));
    // A–Z (the list comes sorted by name) or the most money pending first.
    return byDue ? [...shown].sort((a, b) => (owed?.get(b.id) ?? 0) - (owed?.get(a.id) ?? 0)) : shown;
  }, [customers, q, group, leads, byDue, owed]);
  const leadCount = (customers ?? []).filter((c) => c.stage === 'lead').length;
  const followDue = (customers ?? []).filter((c) => c.stage === 'lead' && c.followUp && c.followUp <= todayISO()).length;
  const groups = groupsIn(customers);

  // Phone buttons inside a row: act, without opening the customer.
  const stop = (e: React.MouseEvent, run: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  const moreActions = () =>
    void moreSheet({
      buttons: [
        ...(extraOn(settings, 'visits') ? [{ text: t('Field visits'), handler: () => router.push('/tabs/customers/visits') }] : []),
        ...(isOwner ? [{ text: t('Import from Excel'), handler: () => router.push('/tabs/items/import?kind=customers') }] : []),
        { text: t('Cancel'), role: 'cancel' },
      ],
    });

  return (
    <PageShell
      title={t('Customers')}
      padded={false}
      big
      below={
        <>
          <IonSearchbar className="head-search" value={q} onIonInput={(e) => setQ(String(e.detail.value ?? ''))} placeholder={t('Search name or phone')} />
          <div className="head-actions">
            <IonButton fill="outline" className="head-btn" onClick={() => void fromContacts()}>
              <IonIcon icon={downloadOutline} slot="start" color="primary" />
              {t('Import contacts')}
            </IonButton>
            <IonButton fill="outline" className="head-btn" routerLink="/tabs/customers/reminders">
              <IonIcon icon={notificationsOutline} slot="start" />
              {t('Reminders')}
              {(dueCount ?? 0) > 0 && <IonBadge color="danger">{dueCount}</IonBadge>}
            </IonButton>
            <IonButton fill="outline" className="head-btn head-more" onClick={moreActions} aria-label={t('More')}>
              <IonIcon icon={ellipsisHorizontal} slot="icon-only" />
            </IonButton>
          </div>
        </>
      }
    >
      {groups.length > 0 && (
        <div className="filter-chips pill-chips">
          <IonChip className={!group ? 'on' : undefined} onClick={() => setGroup(null)}>
            {t('All')}
          </IonChip>
          {groups.map((g) => (
            <IonChip key={g} className={group === g ? 'on' : undefined} onClick={() => setGroup(group === g ? null : g)}>
              {g}
            </IonChip>
          ))}
        </div>
      )}
      {(leadCount > 0 || leads) && (
        <div className="filter-chips pill-chips">
          <IonChip className={!leads ? 'on' : undefined} onClick={() => setLeads(false)}>
            {t('Customers')}
          </IonChip>
          <IonChip className={leads ? 'on' : undefined} onClick={() => setLeads(true)}>
            {t('Enquiries')} ({leadCount}){followDue > 0 && <IonBadge color="danger">{followDue}</IonBadge>}
          </IonChip>
        </div>
      )}
      {customers && customers.length === 0 ? (
        <EmptyState icon={peopleOutline} title={t('No customers yet')} text={t('Add customers here, or directly while creating an invoice.')} />
      ) : (
        <>
          <div className="list-head">
            <h3>
              {leads ? t('Enquiries') : t('All customers')} · {filtered.length}
            </h3>
            <button type="button" onClick={() => setByDue(!byDue)}>
              {byDue ? t('Sort: most due') : t('Sort: A–Z')}
            </button>
          </div>
          {desk ? (
            <div className="desk-table-wrap">
              <table className="dh-table desk-table">
                <thead>
                  <tr>
                    <th>{t('Name')}</th>
                    <th>{t('Mobile')}</th>
                    <th>{t('Group')}</th>
                    <th>{t('City')}</th>
                    <th className="r">{t('Pending')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => {
                    const pending = owed?.get(c.id) ?? 0;
                    return (
                      <tr key={c.id} className="dh-row" onClick={() => router.push(`/tabs/customers/${c.id}`)}>
                        <td>
                          <b>{c.name}</b>
                          {c.stage === 'lead' && <span className="dh-sub"> · {[t('Enquiry'), c.followUp ? t('Follow up {date}', { date: dateIN(c.followUp) }) : ''].filter(Boolean).join(' · ')}</span>}
                        </td>
                        <td>{c.phone ? formatIndianMobile(c.phone) : ''}</td>
                        <td>{c.group ?? ''}</td>
                        <td>{c.billingAddress.city ?? ''}</td>
                        <td className={pending > 0 ? 'r text-danger' : 'r'}>{pending > 0 ? rupees(pending) : '—'}</td>
                        <td className="r">
                          {c.phone && (
                            <button type="button" className="dh-link" onClick={(e) => stop(e, () => openWhatsApp(c.phone))}>
                              WhatsApp
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
          <IonList className="card-list">
            {filtered.map((c) => {
              const pending = owed?.get(c.id) ?? 0;
              return (
                <IonItem key={c.id} routerLink={`/tabs/customers/${c.id}`} detail={false} lines="none" className="card-row">
                  <div className="avatar big" slot="start">
                    {c.name.slice(0, 1).toUpperCase()}
                  </div>
                  <IonLabel>
                    <h2>{c.name}</h2>
                    <p>{c.phone ? formatIndianMobile(c.phone) : c.billingAddress.city ?? ''}</p>
                    {pending > 0 && <p className="text-danger row-due">{t('{amount} pending', { amount: rupees(pending) })}</p>}
                    {c.stage === 'lead' && (
                      <p className={c.followUp && c.followUp <= todayISO() ? 'text-danger' : undefined}>
                        {[c.enquiry, c.followUp ? t('Follow up {date}', { date: dateIN(c.followUp) }) : ''].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </IonLabel>
                  {c.phone && (
                    <div slot="end" className="row-icons">
                      <button type="button" aria-label={t('Call')} onClick={(e) => stop(e, () => callPhone(c.phone!))}>
                        <IonIcon icon={callOutline} />
                      </button>
                      <button type="button" aria-label={t('WhatsApp')} onClick={(e) => stop(e, () => openWhatsApp(c.phone))}>
                        <IonIcon icon={chatbubbleOutline} />
                      </button>
                    </div>
                  )}
                </IonItem>
              );
            })}
          </IonList>
          )}
        </>
      )}
      {!leads && !q && (customers?.length ?? 0) < 10 && (
        <button type="button" className="hint-card" onClick={() => void fromContacts()}>
          <span className="hint-icon">
            <IonIcon icon={personAddOutline} />
          </span>
          <span>
            <b>{t('Bring in your regulars')}</b>
            <small>{t('Import from your phone to bill faster, track credit and send payment reminders.')}</small>
          </span>
        </button>
      )}
      <IonFab slot="fixed" vertical="bottom" horizontal="end">
        <IonButton routerLink="/tabs/customers/new" className="fab-new">
          <IonIcon icon={add} slot="start" /> {t('Add customer')}
        </IonButton>
      </IonFab>
    </PageShell>
  );
}
