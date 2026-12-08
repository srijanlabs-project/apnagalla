import { IonButton, IonIcon, IonItem, IonLabel, IonList, IonListHeader, IonNote, useIonRouter, useIonToast } from '@ionic/react';
import { todayISO } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { chevronBackOutline, chevronForwardOutline } from 'ionicons/icons';
import { useState } from 'react';
import { DEFAULT_CLOSING, dayEndModeOf, dayEndOn, dayOpened } from '../../lib/dayEnd';
import { useLocation } from 'react-router-dom';
import { FormSection, MoneyField, SelectField, TextField } from '../../components/Fields';
import PageShell from '../../components/PageShell';
import { useBusiness } from '../../lib/business';
import { cashDay, closeDay, closeDayTakingOut, type CashLine, openDay } from '../../lib/cashbook';
import { shareDayEndReport } from '../../lib/dayEndReport';
import { accountName, bankAccountsOf } from '../../lib/money';
import { dateIN, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { modeLabel } from '../../lib/ledger';

const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function Lines({ title, lines, sign }: { title: string; lines: CashLine[]; sign: '+' | '−' }) {
  return (
    <IonList inset className="flush-list">
      <IonListHeader>
        <IonLabel>{title}</IonLabel>
        <IonNote className="ion-padding-end">{rupees(lines.reduce((a, l) => a + l.amount, 0))}</IonNote>
      </IonListHeader>
      {lines.length === 0 && (
        <IonItem lines="none">
          <IonNote>{t('None')}</IonNote>
        </IonItem>
      )}
      {lines.map((l, i) => (
        <IonItem key={i} routerLink={l.href} detail={false}>
          <IonLabel>{l.label}</IonLabel>
          <IonNote slot="end" className={sign === '−' ? 'text-danger' : 'text-success'}>
            {sign}
            {rupees(l.amount)}
          </IonNote>
        </IonItem>
      ))}
    </IonList>
  );
}

/**
 * Daily cash book with Counter Open (morning cash count) and Counter Close (day-end cash count).
 * One step at a time: before Counter Open only the morning count shows; after it, a Counter Close
 * button opens the closing count; once closed, the result and the day-end report.
 */
export default function CashBookScreen() {
  const { actor, isOwner, settings } = useBusiness();
  const [toast] = useIonToast();
  const router = useIonRouter();
  const asked = new URLSearchParams(useLocation().search).get('date');
  const [date, setDate] = useState(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : todayISO());
  const day = useLiveQuery(() => cashDay(actor.businessId, date), [actor.businessId, date]);
  const opened = useLiveQuery(async () => (await dayOpened(actor.businessId, date)) ?? false, [actor.businessId, date]);
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState('');
  // Day-end: cash taken out of the counter after counting (to the bank, or home).
  const [toBank, setToBank] = useState<number | null>(null);
  const [toHome, setToHome] = useState<number | null>(null);
  const [bankId, setBankId] = useState<string | null>(null);
  const banks = useLiveQuery(() => bankAccountsOf(actor.businessId), [actor.businessId]) ?? [];
  const [sharing, setSharing] = useState(false);
  // The day whose Counter Close count is open (tapped Counter Close or Count again).
  const [closeFor, setCloseFor] = useState<string | null>(null);
  if (!day || opened === undefined) return null;
  /** Open the Counter Close count and bring it into view (it sits below the day's cash lines). */
  const openClose = () => {
    setCloseFor(date);
    setTimeout(() => document.getElementById('counter-close')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };
  const share = () => {
    setSharing(true);
    void shareDayEndReport(actor.businessId, date)
      .catch((e: Error) => toast({ message: e.message, duration: 3000, position: 'top', color: 'danger' }))
      .finally(() => setSharing(false));
  };
  /** After closing: say so, and offer the day-end report right away. */
  const closed = () =>
    void toast({ message: t('Counter closed · report ready'), duration: 6000, position: 'top', color: 'success', buttons: [{ text: t('Share report'), handler: share }] });
  const takenOut = (toBank ?? 0) + (toHome ?? 0);
  const left = counted != null ? counted - takenOut : null;
  const canClose = !day.close || isOwner;
  const isToday = date === todayISO();
  // Today's Counter Open is still to do (and the day wasn't already closed without it).
  const needsOpen = opened === false && isToday && !day.close;
  // Billing waits for Counter Open (unless the store chose "Only remind"), so closing waits too.
  const mustOpen = dayEndOn(settings) && dayEndModeOf(settings) !== 'remind';
  const now = new Date();
  const late = isToday && `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` >= (settings.closingTime || DEFAULT_CLOSING);
  // The count form: after tapping Counter Close / Count again, or straight away for an earlier day left open.
  const showForm = canClose && (closeFor === date || (!isToday && !day.close));
  const others = Object.entries(day.otherModes).filter(([, v]) => v !== 0);

  return (
    <PageShell title={t('Cash book')} backHref="/tabs/more">
      <div className="period-row">
        <IonButton fill="clear" onClick={() => setDate(shift(date, -1))} aria-label={t('Previous day')}>
          <IonIcon icon={chevronBackOutline} slot="icon-only" />
        </IonButton>
        <strong>{date === todayISO() ? t('Today') : dateIN(date)}</strong>
        <IonButton fill="clear" disabled={date >= todayISO()} onClick={() => setDate(shift(date, 1))} aria-label={t('Next day')}>
          <IonIcon icon={chevronForwardOutline} slot="icon-only" />
        </IonButton>
      </div>

      <div className="dash-grid">
        <div className="dash-card">
          <span>{t('Opening cash')}</span>
          <strong>{rupees(day.opening)}</strong>
        </div>
        <div className="dash-card">
          <span>{t('Cash in drawer (expected)')}</span>
          <strong>{rupees(day.expected)}</strong>
        </div>
      </div>
      <details className="cash-help">
        <summary>{t('How is this worked out?')}</summary>
        <p className="cash-formula">
          {t('Opening cash')} {rupees(day.opening)}
          <br />+ {t('Cash in')} {rupees(day.cashIn.reduce((a, l) => a + l.amount, 0))}
          <br />− {t('Cash out')} {rupees(day.cashOut.reduce((a, l) => a + l.amount, 0))}
          <br />= <strong>{t('Cash in drawer (expected)')} {rupees(day.expected)}</strong>
        </p>
        <ul>
          <li>{t('Opening cash: the cash counted at the last day-end (or, if a day was not closed, what the app expected then).')}</li>
          <li>{t('Cash in: bills and khata payments taken in cash, other income and loans received in cash. For change given back, only the bill amount counts.')}</li>
          <li>{t('Cash out: expenses, supplier payments, refunds and withdrawals paid in cash, and cash moved to the bank.')}</li>
          <li>{t('UPI, card, bank and cheque money never enters the drawer; it is shown under “Not in the drawer”.')}</li>
          <li>{t('Counter Close: count the cash. Short or extra = counted − expected. Tomorrow starts from the counted cash.')}</li>
          <li>{t('Counter Open: the morning count is only a check against last night’s count; it does not change these figures.')}</li>
        </ul>
      </details>

      {opened ? (
        <p className="section-note ion-padding-horizontal">
          {t('Opened by {name}: {amount} counted in the counter', { name: opened.closedByName ?? '', amount: rupees(opened.counted) })}
          {opened.counted !== opened.expected ? ` (${opened.counted < opened.expected ? t('short {amount}', { amount: rupees(opened.expected - opened.counted) }) : t('extra {amount}', { amount: rupees(opened.counted - opened.expected) })})` : ''}
        </p>
      ) : (
        needsOpen && (
          <FormSection title={t('Counter Open')} note={t('Count the cash in the counter before the first sale.')}>
            <MoneyField label={t('Cash in the counter now')} value={openCount} onChange={setOpenCount} />
            <NoteCounter onTotal={setOpenCount} />
            {openCount != null && openCount !== day.opening && (
              <p className={openCount < day.opening ? 'text-danger' : 'text-success'}>
                {openCount < day.opening ? t('Short {amount}', { amount: rupees(day.opening - openCount) }) : t('Extra {amount}', { amount: rupees(openCount - day.opening) })}
              </p>
            )}
            <IonButton
              expand="block"
              disabled={openCount == null}
              onClick={() =>
                void openDay(actor, date, day.opening, openCount!).then(() => {
                  setOpenCount(null);
                  void toast({ message: t('Counter opened'), duration: 1500, position: 'top', color: 'success' });
                  // Opened: back to where the seller came from (Home's card, New sale…), so billing can start.
                  if (router.canGoBack()) router.goBack();
                  else router.push('/tabs/home', 'back');
                })
              }
            >
              {t('Counter Open')}
            </IonButton>
          </FormSection>
        )
      )}

      {day.cashIn.length + day.cashOut.length === 0 ? (
        <p className="section-note ion-padding-horizontal">{t('No cash in or out on this day.')}</p>
      ) : (
        <>
          {day.cashIn.length > 0 && <Lines title={t('Cash in')} lines={day.cashIn} sign="+" />}
          {day.cashOut.length > 0 && <Lines title={t('Cash out')} lines={day.cashOut} sign="−" />}
        </>
      )}

      {others.length > 0 && (
        <IonList inset className="flush-list">
          <IonListHeader>
            <IonLabel>{t('Not in the drawer')}</IonLabel>
          </IonListHeader>
          {others.map(([mode, amount]) => (
            <IonItem key={mode}>
              <IonLabel>{modeLabel(mode as never)}</IonLabel>
              <IonNote slot="end">{rupees(amount)}</IonNote>
            </IonItem>
          ))}
        </IonList>
      )}

      {needsOpen && !mustOpen && closeFor !== date && (
        <IonButton className="ion-margin-horizontal" fill="clear" size="small" onClick={openClose}>
          {t('Closing without Counter Open? Counter Close')}
        </IonButton>
      )}
      {(!needsOpen || closeFor === date) && (
        <div id="counter-close">
          <FormSection title={t('Counter Close')}>
            {day.close && (
              <p>
                {t('Counted {counted} by {name}', { counted: rupees(day.close.counted), name: day.close.closedByName ?? '' })} ·{' '}
                <strong className={day.close.difference < 0 ? 'text-danger' : day.close.difference > 0 ? 'text-success' : ''}>
                  {day.close.difference === 0 ? t('Matches') : day.close.difference < 0 ? t('Short {amount}', { amount: rupees(-day.close.difference) }) : t('Extra {amount}', { amount: rupees(day.close.difference) })}
                </strong>
                {day.close.note ? ` · ${day.close.note}` : ''}
              </p>
            )}
            {day.close && (
              <IonButton expand="block" fill="outline" disabled={sharing} onClick={share}>
                {sharing ? t('Making the report…') : t('Day-end report (PDF)')}
              </IonButton>
            )}
            {showForm ? (
              <>
                <MoneyField label={t('Cash counted in the drawer')} value={counted} onChange={setCounted} />
                <NoteCounter onTotal={setCounted} />
                {isOwner && counted == null && (
                  <IonButton
                    fill="clear"
                    size="small"
                    onClick={() =>
                      void closeDay(actor, day, day.expected, t('Closed at the expected amount')).then(closed)
                    }
                  >
                    {t('Close with expected amount ({amount})', { amount: rupees(day.expected) })}
                  </IonButton>
                )}
                {counted != null && counted !== day.expected && (
                  <p className={counted < day.expected ? 'text-danger' : 'text-success'}>
                    {counted < day.expected ? t('Short {amount}', { amount: rupees(day.expected - counted) }) : t('Extra {amount}', { amount: rupees(counted - day.expected) })}
                  </p>
                )}
                {isOwner && counted != null && !day.close && (
                  <>
                    <p className="section-note">{t('Taking cash out of the counter now? Enter it here, so tomorrow’s opening count matches.')}</p>
                    <MoneyField label={t('Put in the bank')} value={toBank} onChange={setToBank} />
                    {!!toBank && banks.length > 1 && (
                      <SelectField label={t('Bank account')} value={bankId ?? banks[0]!.id} options={banks.map((b) => ({ value: b.id, label: accountName(b) }))} onChange={setBankId} />
                    )}
                    <MoneyField label={t('Owner took home')} value={toHome} onChange={setToHome} />
                    {takenOut > 0 && left != null && (
                      <p className={left < 0 ? 'text-danger' : ''}>
                        <strong>{left < 0 ? t('You can’t take out more than the cash counted') : t('Left in the counter for tomorrow: {amount}', { amount: rupees(left) })}</strong>
                      </p>
                    )}
                  </>
                )}
                <TextField label={t('Note (optional)')} value={note} onChange={setNote} />
                <IonButton
                  expand="block"
                  disabled={counted == null || (left != null && left < 0)}
                  onClick={() =>
                    void (takenOut > 0 && !day.close
                      ? closeDayTakingOut(actor, day, counted!, { bank: toBank ?? 0, bankAccountId: bankId ?? banks[0]?.id ?? null, home: toHome ?? 0 }, note)
                      : closeDay(actor, day, counted!, note)
                    )
                      .then(() => {
                        setCounted(null);
                        setNote('');
                        setToBank(null);
                        setToHome(null);
                        closed();
                      })
                      .catch((e: Error) => void toast({ message: e.message, duration: 3000, position: 'top', color: 'danger' }))
                  }
                >
                  {day.close ? t('Count again') : t('Counter Close')}
                </IonButton>
                <p className="section-note">{t('Tomorrow starts with the cash left in the counter. Cash moved to the bank or taken out after closing is taken off too.')}</p>
              </>
            ) : !day.close ? (
              <IonButton expand="block" fill={late ? 'solid' : 'outline'} onClick={openClose}>
                {t('Counter Close')}
              </IonButton>
            ) : (
              isOwner && (
                <IonButton fill="clear" size="small" onClick={openClose}>
                  {t('Count again')}
                </IonButton>
              )
            )}
          </FormSection>
        </div>
      )}
    </PageShell>
  );
}

const NOTES = [500, 200, 100, 50, 20, 10] as const;

/** Count by notes: type how many of each note, the total goes into "Cash counted". Coins go in "Coins ₹". */
function NoteCounter({ onTotal }: { onTotal: (paise: number) => void }) {
  const [open, setOpen] = useState(false);
  const [n, setN] = useState<Record<string, number>>({});
  if (!open)
    return (
      <IonButton fill="clear" size="small" onClick={() => setOpen(true)}>
        {t('Count by notes')}
      </IonButton>
    );
  const update = (k: string, v: number) => {
    const next = { ...n, [k]: v };
    setN(next);
    const total = NOTES.reduce((a, note) => a + note * (next[note] ?? 0), 0) + (next.coins ?? 0);
    onTotal(total * 100);
  };
  return (
    <div className="note-counter">
      {NOTES.map((note) => (
        <label key={note}>
          <span>₹{note} ×</span>
          <input type="number" inputMode="numeric" min={0} value={n[note] ?? ''} onChange={(e) => update(String(note), Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
        </label>
      ))}
      <label>
        <span>{t('Coins ₹')}</span>
        <input type="number" inputMode="numeric" min={0} value={n.coins ?? ''} onChange={(e) => update('coins', Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
      </label>
    </div>
  );
}
