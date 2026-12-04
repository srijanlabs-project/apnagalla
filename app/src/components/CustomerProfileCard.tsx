import { IonButton } from '@ionic/react';
import { LANG_NAMES, todayISO, type Lang } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { useBusiness } from '../lib/business';
import { ageOn, canMessage, customerStats, dayText, genderLabel, isMinor, nextDate } from '../lib/customerProfile';
import type { Customer } from '../lib/db';
import { daysBetween } from '../lib/desktopHome';
import { dateIN, rupees } from '../lib/format';
import { t } from '../lib/i18n';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <small>{label}</small>
      <b>{children}</b>
    </div>
  );
}

/** Customer page → Profile: what the shop knows about them, and what their bills say. */
export default function CustomerProfileCard({ c, extra }: { c: Customer; extra?: ReactNode }) {
  const { actor } = useBusiness();
  const stats = useLiveQuery(() => customerStats(actor.businessId, c.id), [actor.businessId, c.id]);
  const today = todayISO();
  const bday = nextDate(c.birthday, today);
  const anniv = nextDate(c.anniversary, today);
  const age = ageOn(c.birthday, today);
  const soon = (d: string | null) => (d ? daysBetween(today, d) : null);
  const when = (d: string | null) => {
    const n = soon(d);
    return n == null ? '' : n === 0 ? ` · ${t('today')}` : n <= 30 ? ` · ${t('in {n} days', { n })}` : '';
  };
  const empty = !c.birthday && !c.anniversary && !c.gender && !c.tags?.length && !c.profileNote && !c.language;

  return (
    <section className="bill-card">
      <h3 className="section-title">{t('Profile')}</h3>
      {empty ? (
        <p className="section-note">{t('No birthday or other details yet. Add them in Edit to send wishes on the day.')}</p>
      ) : (
        <div className="profile-grid">
          {c.birthday && (
            <Fact label={t('Birthday')}>
              {dayText(c.birthday)}
              {age != null ? ` (${age})` : ''}
              {when(bday)}
            </Fact>
          )}
          {c.anniversary && (
            <Fact label={t('Anniversary')}>
              {dayText(c.anniversary)}
              {when(anniv)}
            </Fact>
          )}
          {c.gender && <Fact label={t('Gender')}>{genderLabel(c.gender)}</Fact>}
          {c.language && <Fact label={t('Language')}>{LANG_NAMES[c.language as Lang] ?? c.language}</Fact>}
        </div>
      )}
      {!!c.tags?.length && (
        <p>
          {c.tags.map((tag) => (
            <span key={tag} className="tag-chip">
              {tag}
            </span>
          ))}
        </p>
      )}
      {c.profileNote && <p className="section-note">{c.profileNote}</p>}
      <p className="section-note">
        {isMinor(c)
          ? t('Under 18: no offers or wishes.')
          : canMessage(c)
            ? t('Agreed to offers and wishes on {ways} (recorded by {name}, {date}).', {
                ways: [c.consent?.whatsapp ? 'WhatsApp' : '', c.consent?.sms ? 'SMS' : ''].filter(Boolean).join(', '),
                name: c.consent!.byName,
                date: dateIN(c.consent!.at.slice(0, 10)),
              })
            : t('Has not agreed to offers and wishes yet.')}
      </p>

      {stats && stats.bills > 0 && (
        <>
          <h3 className="section-title">{t('From their bills')}</h3>
          <div className="profile-grid">
            <Fact label={t('Bills')}>{stats.bills}</Fact>
            <Fact label={t('Total spent')}>{rupees(stats.spent)}</Fact>
            <Fact label={t('Average bill')}>{rupees(stats.average)}</Fact>
            <Fact label={t('First bill')}>{stats.first ? dateIN(stats.first) : '—'}</Fact>
            <Fact label={t('Last bill')}>{stats.last ? dateIN(stats.last) : '—'}</Fact>
            {stats.every != null && <Fact label={t('Comes about every')}>{t('{n} days', { n: stats.every })}</Fact>}
          </div>
          {stats.top.length > 0 && <p className="section-note">{t('Buys most: {list}', { list: stats.top.map((x) => x.name).join(', ') })}</p>}
        </>
      )}
      {extra}
      <IonButton size="small" fill="outline" routerLink={`/tabs/customers/${c.id}/edit`}>
        {t('Edit profile')}
      </IonButton>
    </section>
  );
}
