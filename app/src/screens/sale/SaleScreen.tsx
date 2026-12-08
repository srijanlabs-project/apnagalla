import { IonBackButton, IonButton, IonButtons, IonChip, IonContent, IonFooter, IonHeader, IonIcon, IonPage, IonSpinner, IonTitle, IonToolbar, useIonAlert, useIonRouter, useIonToast, useIonViewWillLeave } from '@ionic/react';
import { isAreaPricing, formatPaise, type PaymentMode } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import BarcodeScanner from '../../components/BarcodeScanner';
import { canPrint, loadPrinter, printKot } from '../../lib/printer';
import { extraOn } from '../../lib/shopExtras';
import { usePrint } from '../../lib/usePrint';
import PaySheet from '../../components/PaySheet';
import { useBusiness } from '../../lib/business';
import { db, type DocLine, type Invoice, type Item } from '../../lib/db';
import { isAreaLine, lineSize, rupees } from '../../lib/format';
import { t } from '../../lib/i18n';
import { pdfFileName, pdfInputFor, renderPdf, sharePdf } from '../../lib/pdf';
import { CAN_CREATE_INVOICES, webInvoiceNote } from '../../lib/platform';
import { computeTotals, deleteDraft, effectiveGstType, nameWalkInBill, newInvoiceDraft, recordPayments, saveInvoice, type NewPayment } from '../../lib/repo';
import { amountLine, parseCalc } from '../../lib/counterKeys';
import CounterKeys from './CounterKeys';
import CustomerPicker, { WALK_IN } from '../docs/CustomerPicker';
import { qtyForAmount } from '../../lib/fresh';
import { checkVoucherOnline, payWithVoucher } from '../../lib/retailExtras';
import CreditPaySheet from '../../components/CreditPaySheet';
import { payWithCredit } from '../../lib/credit';
import { applyExchange, creditOverLimit } from '../../lib/khata';
import { moneyOf } from '../../lib/ledger';
import { repriceLines, sellable } from '../../lib/pricing';
import { useQuickItems } from '../../lib/quickItems';
import { splitQty } from './ItemSearch';
import { CustomerPill } from './SaleTop';
import { arrowBack, arrowForward, bookOutline, chevronDown, pauseOutline } from 'ionicons/icons';
import { QuickGrid, useWide } from './Cart';
import { useScanToBill } from '../../lib/useScanToBill';
import { postDisplay } from '../../lib/customerDisplay';
import { useOffers } from '../../lib/useOffers';
import LineEditor, { lineFromItem } from '../docs/LineEditor';
import SaleDone from './SaleDone';
import SaleTop from './SaleTop';
import ItemSearch from './ItemSearch';
import SearchResults from './SearchResults';
import Cart from './Cart';
import type { SaleCtx } from './saleTypes';
import { scaleOf } from '../../lib/scale';
import { loyaltyOf, pointsOf, redeemPoints } from '../../lib/loyalty';
import { addOrMerge } from '../../lib/mergeLines';

/** What the counter shows after a sale is saved. */
interface Done {
  invoice: Invoice;
  paid: number;
  change: number;
}

/**
 * Counter billing: tap or search items, adjust quantities, take the money, done. The customer is
 * "Walk-in" unless one is picked; a walk-in customer pays in full, a named one may owe a balance.
 * A bill can be held (kept as a draft) to serve the next customer and resumed later.
 */
/** Units sold whole: never offered as "₹20 of …". */
const COUNTED_UNITS = new Set(['pcs', 'pc', 'nos', 'no', 'box', 'pack', 'packet', 'dozen', 'pair', 'set', 'bottle', 'can', 'piece', 'unit']);

export default function SaleScreen() {
  const { actor, profile, settings, upiIds, ledger, perms } = useBusiness();
  const location = useLocation();
  const router = useIonRouter();
  const [toast] = useIonToast();
  const [alert] = useIonAlert();
  const [alertTable] = useIonAlert();
  const [bill, setBill] = useState<Invoice | null>(null);
  const [q, setQ] = useState('');
  const [picker, setPicker] = useState(false);
  const [editing, setEditing] = useState<{ line: DocLine; isNew: boolean; saveNew?: boolean } | null>(null);
  const [paying, setPaying] = useState(false);
  const wide = useWide();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [scanning, setScanning] = useState(false);
  // Counter keys: the calculator's typed amount, how Pay opens, and Khata waiting for a customer.
  const [calc, setCalc] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('cash');
  const [khataPick, setKhataPick] = useState(false);
  const printer = usePrint();
  const regular = effectiveGstType(profile) === 'regular';

  const heldId = new URLSearchParams(location.search).get('held');
  const [creditUse, setCreditUse] = useState<{ noteId: string; number: string; left: number } | null>(null);
  const [usePoints, setUsePoints] = useState(false);
  const [creditPick, setCreditPick] = useState(false);
  const [couponOpen, setCouponOpen] = useState(false);
  const [voucherUse, setVoucherUse] = useState<{ code: string; left: number } | null>(null);
  // Exchange: goods returned on an old bill (credit note made) pay for this one.
  const exchangeFrom = new URLSearchParams(location.search).get('exchange');
  const exchange = useLiveQuery(async () => {
    if (!exchangeFrom) return null;
    const old = await db.invoices.get(exchangeFrom);
    return old ? { old, credit: moneyOf(old, ledger).refundDue } : null;
  }, [exchangeFrom, ledger]);

  // Start a fresh bill, or resume a held one.
  useEffect(() => {
    void (async () => {
      const held = heldId ? await db.invoices.get(heldId) : undefined;
      if (held && held.status === 'draft') return setBill(held);
      const d = await newInvoiceDraft(actor);
      const old = exchangeFrom ? await db.invoices.get(exchangeFrom) : undefined;
      setBill({ ...d, billTo: old?.billTo ?? WALK_IN, notes: '' });
    })();
    // Only a new store or a different held bill starts over; never a sync or a payment elsewhere.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldId, exchangeFrom, actor.businessId]);

  const items = useLiveQuery(
    () =>
      db.items
        .where('[businessId+name]')
        .between([actor.businessId, ''], [actor.businessId, '￿'])
        .filter(sellable)
        .toArray(),
    [actor.businessId],
  );
  const quick = useQuickItems(actor.businessId, items);
  // Wholesale / special customers get those prices.
  const customerId = bill?.billTo?.customerId;
  const pointsLeft = useLiveQuery(async () => (customerId && loyaltyOf(settings).enabled ? (await pointsOf(actor.businessId, customerId)).balance : 0), [customerId, settings, actor.businessId]) ?? 0;
  const level = useLiveQuery(async () => (customerId ? ((await db.customers.get(customerId))?.priceLevel ?? 'retail') : 'retail'), [customerId]) ?? 'retail';
  const custom = useLiveQuery(async () => (customerId ? (await db.customers.get(customerId))?.itemPrices : undefined), [customerId]);
  const heldBills = useLiveQuery(
    () =>
      db.invoices
        .where('businessId')
        .equals(actor.businessId)
        .filter((i) => i.status === 'draft' && !!i.held && !i.deleted)
        .toArray(),
    [actor.businessId],
  );
  const matches = useMemo(() => {
    const raw = splitQty(q)?.text ?? q.trim();
    const s = raw.toLowerCase();
    if (!s) return [];
    return (items ?? []).filter((i) => i.name.toLowerCase().includes(s) || i.barcode === raw || (!!i.salt && i.salt.toLowerCase().includes(s))).slice(0, 30);
  }, [items, q]);

  // "20 dhania" / "₹20 dhania": sell that many rupees' worth (loose goods), worked out from the item's price.
  const byAmount = useMemo(() => {
    const m = /^(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)\s+(.{2,})$/i.exec(q.trim());
    if (!m) return null;
    const amount = Math.round(Number(m[1]) * 100);
    const name = m[2]!.toLowerCase();
    const found = (items ?? []).filter((i) => i.rate > 0 && i.name.toLowerCase().includes(name) && !isAreaPricing(i.pricing) && !i.trackSerial && !COUNTED_UNITS.has(i.unit.toLowerCase())).slice(0, 3);
    return amount > 0 && found.length ? { amount, found } : null;
  }, [items, q]);

  function addForAmount(it: Item, amount: number) {
    const line = lineFromItem(it, level, custom);
    patch((cur) => ({ lines: [...cur.lines, { ...line, qty: qtyForAmount(amount, line.rate, line.taxPct, line.rateIncludesTax) }] }));
    setQ('');
  }

  const totals = useMemo(() => (bill ? computeTotals(bill) : null), [bill]);
  // R15 B8: the customer display (a second window) follows the cart.
  useEffect(() => {
    if (!bill || !totals) return;
    postDisplay({ shop: profile.name, lines: bill.lines.map((l, i) => ({ name: l.name, qty: l.qty, unit: l.unit, amount: totals.lines[i]?.amount ?? 0 })), total: totals.grandTotal, upi: null });
  }, [bill, totals, profile.name]);
  useOffers(actor.businessId, bill?.lines, bill?.date, !!bill, (lines) => setBill((cur) => (cur ? { ...cur, lines } : cur)), bill?.coupon, bill?.taxMode === 'none', bill?.billTo?.customerId);

  // Camera scans: a repeat asks "Add 1 more?" when the store wants it.
  const scanToBill = useScanToBill({
    businessId: actor.businessId,
    lines: () => bill?.lines ?? [],
    confirmRepeat: settings.confirmRepeatScan !== false,
    addNew: (it) => {
      if (isAreaPricing(it.pricing) || it.trackSerial) setScanning(false);
      addItem(it);
    },
    addOne: (lineId) => step(lineId, 1),
    scale: scaleOf(settings),
    addWeighed: (it, qty) => patch((cur) => ({ lines: [...cur.lines, { ...lineFromItem(it, level, custom), qty }] })),
    unknown: (code) => void byBarcode(code),
  });

  // R13 keyboard billing (a computer at the counter): F2 hold and start a new bill, F4 search, F8 pay, Esc clears the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || paying) return;
      if (e.key === 'F2') {
        e.preventDefault();
        if (bill?.lines.length) void hold();
        else startNew();
      } else if (e.key === 'F4') {
        e.preventDefault();
        void (document.querySelector('.sale-content ion-searchbar') as HTMLIonSearchbarElement | null)?.setFocus();
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (bill?.lines.length) setPaying(true);
      } else if (e.key === 'Escape' && q) setQ('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Counter keys: while a bill is being made, the header and the bottom tabs slide away after 3 seconds, so the bill and
  // the keys get the room. The "New sale ⌄" strip brings them back; an empty bill always shows them.
  const billing = extraOn(settings, 'counterKeys') && !wide && !done && !!bill?.lines.length;
  const [folded, setHidden] = useState(false);
  const hidden = billing && folded;
  useEffect(() => {
    if (!billing || folded) return;
    const id = setTimeout(() => setHidden(true), 3000);
    return () => clearTimeout(id);
  }, [billing, folded]);
  useEffect(() => {
    document.body.classList.toggle('fk-tabs-off', hidden);
    return () => document.body.classList.remove('fk-tabs-off');
  }, [hidden]);
  useIonViewWillLeave(() => setHidden(false));

  if (!CAN_CREATE_INVOICES) {
    return (
      <IonPage>
        <IonHeader>
          <IonToolbar>
            <IonButtons slot="start">
              <IonBackButton defaultHref="/tabs/home" />
            </IonButtons>
            <IonTitle>{t('Sale')}</IonTitle>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <p>{webInvoiceNote()}</p>
        </IonContent>
      </IonPage>
    );
  }

  if (!bill || !totals) {
    return (
      <IonPage>
        <IonContent>
          <div className="center-fill">
            <IonSpinner />
          </div>
        </IonContent>
      </IonPage>
    );
  }

  const walkIn = !bill.billTo?.customerId;
  // Points pay what is left after an exchange / credit note, in whole points.
  const afterCredit = Math.max(0, totals.grandTotal - (exchange?.credit ?? 0) - Math.min(creditUse?.left ?? 0, Math.max(0, totals.grandTotal - (exchange?.credit ?? 0))));
  const pointsValue = usePoints ? Math.min(pointsLeft, Math.floor(afterCredit / loyaltyOf(settings).pointValue)) * loyaltyOf(settings).pointValue : 0;
  // A gift voucher pays what is left after the credit note and points, never more than is on it.
  const voucherValue = voucherUse ? Math.min(voucherUse.left, Math.max(0, afterCredit - pointsValue)) : 0;
  const askVoucher = () =>
    void alert({
      header: t('Gift voucher'),
      inputs: [{ name: 'code', placeholder: 'GV123456' }],
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        {
          text: t('Use'),
          handler: (v: { code: string }) => {
            void checkVoucherOnline(actor.businessId, v.code)
              .then((g) => setVoucherUse({ code: g.code, left: g.left }))
              .catch(fail);
          },
        },
      ],
    });
  const patch = (p: Partial<Invoice> | ((cur: Invoice) => Partial<Invoice>)) => setBill((cur) => (cur ? { ...cur, ...(typeof p === 'function' ? p(cur) : p) } : cur));
  const fail = (e: unknown) => void toast({ message: e instanceof Error ? e.message : t('Something went wrong'), duration: 2500, color: 'danger' });

  function addItem(it: Item, qty = 1) {
    // Priced by size: ask for the size straight away.
    if (isAreaPricing(it.pricing) || it.trackSerial) {
      setEditing({ line: lineFromItem(it, level, custom), isNew: true });
      setQ('');
      return;
    }
    patch((cur) => {
      const same = cur.lines.find((l) => l.itemId === it.id && !l.dims);
      if (same) return { lines: cur.lines.map((l) => (l === same ? { ...l, qty: l.qty + qty } : l)) };
      return { lines: [...cur.lines, { ...lineFromItem(it, level, custom), qty }] };
    });
    setQ('');
  }

  /** A scanned or typed barcode: add that item, or offer to create it. */
  function byBarcode(code: string): boolean {
    const it = (items ?? []).find((i) => i.barcode === code);
    if (it) {
      addItem(it);
      return true;
    }
    setScanning(false);
    void alert({
      header: t('Not in your items'),
      message: t('No item has barcode {code}. Add it to your items?', { code }),
      buttons: [
        { text: t('Cancel'), role: 'cancel' },
        { text: t('Add item'), handler: () => router.push(`/tabs/items/new?barcode=${encodeURIComponent(code)}`) },
      ],
    });
    return false;
  }

  function step(lineId: string, by: number) {
    patch((cur) => ({ lines: cur.lines.map((l) => (l.id === lineId ? { ...l, qty: Math.max(0, Math.round((l.qty + by) * 1000) / 1000) } : l)).filter((l) => l.qty > 0) }));
  }

  const keysOn = extraOn(settings, 'counterKeys') && !wide;
  const pending = parseCalc(calc);
  const pendingAmount = pending ? pending.rate * pending.qty : 0;
  /** Calculator: the typed amount goes on the bill as "Item 3". */
  function flushCalc() {
    const p = parseCalc(calc);
    if (!p) return;
    patch((cur) => ({ lines: [...cur.lines, amountLine(t('Item {n}', { n: cur.lines.filter((l) => !l.itemId).length + 1 }), p.rate, p.qty)] }));
    setCalc('');
  }
  /** Cash / UPI on the counter keys: opens the pay sheet on that mode (QR for UPI). */
  function payBy(mode: PaymentMode) {
    if (!bill?.lines.length && !pending) return;
    flushCalc();
    setPayMode(mode);
    setPaying(true);
  }
  /** Khata needs a name: pick the customer first, then save unpaid or part paid. */
  function khata() {
    if (!bill?.lines.length && !pending) return;
    flushCalc();
    setPayMode('cash');
    if (walkIn) {
      setKhataPick(true);
      setPicker(true);
    } else setPaying(true);
  }
  async function nameBill(name: string, phone: string) {
    if (!done) return;
    try {
      const inv = await nameWalkInBill(actor, done.invoice.id, name, phone);
      setDone({ ...done, invoice: inv });
      void toast({ message: t('Name added to the bill.'), duration: 1500 });
    } catch (e) {
      fail(e);
    }
  }

  function startNew() {
    setDone(null);
    setHidden(false);
    setCalc('');
    setQ('');
    if (heldId) router.push('/tabs/sale', 'none', 'replace');
    void newInvoiceDraft(actor).then((d) => setBill({ ...d, billTo: WALK_IN, notes: '' }));
  }


  /** R15 T1: name the table, send the new lines to the kitchen, and keep the bill running. */
  const tablesOn = extraOn(settings, 'tables');
  function pickTable() {
    if (!bill) return;
    void alertTable({
      header: t('Table'),
      inputs: [{ name: 'table', placeholder: t('T1, Garden 2, Parcel…'), value: bill.table ?? '' }],
      buttons: [{ text: t('Cancel'), role: 'cancel' }, { text: t('OK'), handler: (v: { table: string }) => setBill({ ...bill, table: v.table.trim().slice(0, 20) || undefined }) }],
    });
  }
  async function sendKot() {
    if (!bill || !bill.lines.length) return;
    const fresh = bill.lines.slice(bill.kotSent ?? 0);
    if (!fresh.length) return void toast({ message: t('Nothing new for the kitchen.'), duration: 1500 });
    try {
      const p = await loadPrinter();
      if (p && canPrint()) await printKot(p, bill.table || t('Counter'), fresh);
      await saveInvoice(actor, { ...bill, held: true, kotSent: bill.lines.length }, { finalize: false });
      void toast({ message: p && canPrint() ? t('Kitchen ticket printed. Bill kept open for the table.') : t('Sent. Bill kept open for the table (no printer set).'), duration: 1800 });
      startNew();
    } catch (e) {
      fail(e);
    }
  }

  async function hold() {
    if (!bill || !bill.lines.length) return;
    try {
      await saveInvoice(actor, { ...bill, held: true }, { finalize: false });
      void toast({ message: t('Bill held. Tap it at the top to resume.'), duration: 1500 });
      startNew();
    } catch (e) {
      fail(e);
    }
  }

  /** Saves the bill, then the money received (if any). */
  async function finish(parts: NewPayment[], date: string, change: number) {
    if (!bill) return;
    setBusy(true);
    try {
      if (actor.role === 'staff' && settings.creditLimitBlocks && totals) {
        const over = await creditOverLimit(actor.businessId, bill.billTo?.customerId, totals.grandTotal - parts.reduce((a, p) => a + p.amount, 0));
        if (over) throw new Error(t('Above the credit limit of {limit}: ask the owner, or take more payment now.', { limit: rupees(over.limit) }));
      }
      const saved = await saveInvoice(actor, { ...bill, held: false }, { finalize: true });
      if (exchange) await applyExchange(actor, exchange.old.id, saved);
      if (creditUse) await payWithCredit(actor, saved, creditUse.noteId, creditUse.left);
      setCreditUse(null);
      if (usePoints && pointsLeft >= loyaltyOf(settings).minRedeem) await redeemPoints(actor, saved, pointsLeft, settings);
      setUsePoints(false);
      if (voucherUse && voucherValue > 0) await payWithVoucher(actor, saved, voucherUse.code, voucherValue);
      setVoucherUse(null);
      const paid = parts.reduce((a, p) => a + p.amount, 0);
      if (paid > 0) await recordPayments(actor, saved.id, parts, { date });
      setPaying(false);
      setDone({ invoice: saved, paid, change });
      // Auto-print when this phone's printer is set to.
      const p = await loadPrinter();
      if (p?.autoPrint && printer.canPrint) void printer.print('invoice', saved, change);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function shareBill(inv: Invoice) {
    try {
      const pdf = await renderPdf(await pdfInputFor('invoice', inv, settings));
      await sharePdf(pdfFileName('invoice', inv), pdf, `${profile.name}: bill ${inv.number} for ${rupees(inv.totals.grandTotal)}`);
    } catch (e) {
      fail(e);
    }
  }

  /** Short text bill on WhatsApp: no PDF, good for small counter sales. */
  function whatsappText(inv: Invoice, paid: number) {
    const lines = inv.lines.map((l, i) => `${l.name}${isAreaLine(l) ? ` (${lineSize(l)})` : ''} ${l.qty} × ${formatPaise(l.rate)} = ${formatPaise(inv.totals.lines[i]?.amount ?? 0)}`);
    const text = [
      `*${profile.name}*`,
      `Bill ${inv.number} · ${inv.date.split('-').reverse().join('-')}`,
      ...lines,
      `*Total ₹${formatPaise(inv.totals.grandTotal)}*`,
      paid >= inv.totals.grandTotal ? 'Paid. Thank you!' : `Paid ₹${formatPaise(paid)} · Balance ₹${formatPaise(inv.totals.grandTotal - paid)}`,
    ].join('\n');
    const phone = inv.billTo?.phone?.replace('+', '') ?? '';
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank');
  }

  const upi = upiIds.find((u) => u.id === bill.upiIdId) ?? upiIds.find((u) => u.isDefault) ?? upiIds[0] ?? null;
  // The amount is shown in bold, wherever the language puts it in the sentence.
  const [giveBackBefore, giveBackAfter = ''] = t('Give back {amount}').split('{amount}');

  const payable = Math.max(0, totals.grandTotal - (exchange?.credit ?? 0) - Math.min(creditUse?.left ?? 0, Math.max(0, totals.grandTotal - (exchange?.credit ?? 0))) - pointsValue - voucherValue);
  const c: SaleCtx = { bill, patch, q, setQ, items, quick, matches, byAmount, addItem, addForAmount, byBarcode, setScanning, setEditing, settings, perms, level, custom, totals, step, walkIn, exchange, actor, creditUse, setCreditUse, setCreditPick, pointsLeft, usePoints, setUsePoints, pointsValue, voucherUse, setVoucherUse, voucherValue, askVoucher, couponOpen, setCouponOpen, regular, setPicker, done, printer, whatsappText, shareBill, startNew, giveBackBefore, giveBackAfter, keysOn, nameBill };
  return (
    <IonPage className={keysOn && !done ? `fk-page${hidden ? ' fk-hide' : ''}` : undefined}>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/tabs/home" />
          </IonButtons>
          <IonTitle>
            <span className="sale-title">
              {done ? t('Sale saved') : t('New sale')}
              {!done && bill.number ? <small>{t('Bill {number}', { number: bill.number })}</small> : null}
            </span>
          </IonTitle>
          {!done && (
            <IonButtons slot="end">
              <CustomerPill c={c} />
            </IonButtons>
          )}
        </IonToolbar>
        {!done && heldBills && heldBills.length > 0 && (
          <IonToolbar className="held-bar">
            <div className="filter-chips">
              <span className="held-label">{t('Held:')}</span>
              {heldBills.map((h) => (
                <IonChip key={h.id} outline={h.id !== bill.id} color={h.id === bill.id ? 'primary' : undefined} onClick={() => router.push(`/tabs/sale?held=${h.id}`, 'none', 'replace')}>
                  {h.table ? `${h.table} · ` : ''}
                  {h.billTo?.customerId ? h.billTo.name : h.table ? '' : t('Walk-in')} · {rupees(computeTotals(h).grandTotal)}
                </IonChip>
              ))}
            </div>
          </IonToolbar>
        )}
      </IonHeader>

      {done ? (
        <IonContent className="ion-padding">
          <SaleDone c={c} />
        </IonContent>
      ) : (
        <IonContent className={keysOn ? 'sale-content fk-content' : 'sale-content'} scrollY={!keysOn || !!q.trim()}>
          {wide ? (
            // R13: a computer at the counter: search and quick buttons on the left, the bill on the right.
            <div className="sale-wide">
              <div className="sale-wide-left">
                <SaleTop c={c} />
                <ItemSearch c={c} />
                {q.trim() ? <SearchResults c={c} /> : <QuickGrid c={c} />}
                <p className="section-note sale-keys">{t('Keys: Enter adds the top item · 3*rice adds 3 · F2 new bill (holds this one) · F4 search · F8 pay · Esc clears')}</p>
              </div>
              <div className="sale-wide-right">
                <Cart c={c} noQuick />
              </div>
            </div>
          ) : (
            keysOn ? (
              <div className="fk-wrap">
                {hidden && (
                  // The folded header: back, the customer (tap to change), and ⌄ to show the full header and the tabs again.
                  <div className="fk-mini">
                    <button type="button" className="fk-mini-back" aria-label={t('Back')} onClick={() => (router.canGoBack() ? router.goBack() : router.push('/tabs/home', 'back'))}>
                      <IonIcon icon={arrowBack} />
                    </button>
                    <span className="fk-mini-title">{t('New sale')}</span>
                    <CustomerPill c={c} />
                    <button type="button" className="fk-mini-open" aria-label={t('More')} onClick={() => setHidden(false)}>
                      <IonIcon icon={chevronDown} />
                    </button>
                  </div>
                )}
                <ItemSearch c={c} />
                {q.trim() ? <SearchResults c={c} /> : <CounterKeys c={c} calc={calc} setCalc={setCalc} flushCalc={flushCalc} />}
              </div>
            ) : (
            <>
              <ItemSearch c={c} />
              {q.trim() ? <SearchResults c={c} /> : <Cart c={c} />}
              {!q.trim() && <SaleTop c={c} />}
            </>
            )
          )}
        </IonContent>
      )}

      {!done && (
        <IonFooter className="save-bar">
          <IonToolbar>
            <div className="save-bar-row sale-bar">
              {!bill.lines.length && !keysOn && (
                <div className="save-bar-total">
                  <span>{t('Total')}</span>
                  <strong>{rupees(totals.grandTotal)}</strong>
                </div>
              )}
              {tablesOn && (
                <IonButton fill="clear" onClick={pickTable}>
                  {bill.table || t('Table')}
                </IonButton>
              )}
              {tablesOn && bill.lines.length > (bill.kotSent ?? 0) && (
                <IonButton fill="outline" color="warning" onClick={() => void sendKot()}>
                  {t('KOT')}
                </IonButton>
              )}
              {bill.lines.length > 0 && (
                <IonButton fill="outline" className="hold-btn" onClick={() => void hold()} aria-label={t('Hold')}>
                  <IonIcon icon={pauseOutline} slot={keysOn ? 'icon-only' : 'start'} />
                  {!keysOn && t('Hold')}
                </IonButton>
              )}
              {bill.lines.length > 0 && heldId && (
                <IonButton
                  fill="clear"
                  color="medium"
                  onClick={() =>
                    void alert({
                      header: t('Discard this held bill?'),
                      buttons: [
                        { text: t('Keep'), role: 'cancel' },
                        { text: t('Discard'), role: 'destructive', handler: () => void deleteDraft(actor, 'invoice', bill.id).then(startNew).catch(fail) },
                      ],
                    })
                  }
                >
                  {t('Discard')}
                </IonButton>
              )}
              {keysOn ? (
                <div className="fk-pay">
                  <IonButton className="fk-cash" disabled={(!bill.lines.length && !pending) || busy} onClick={() => payBy('cash')}>
                    {busy ? <IonSpinner name="dots" /> : t('Cash {amount}', { amount: rupees(payable + pendingAmount).replace(/\.00$/, '') })}
                  </IonButton>
                  {/* The UPI QR already carries the exact amount, so the button just says UPI. */}
                  <IonButton className="fk-upi" fill="outline" disabled={(!bill.lines.length && !pending) || busy} onClick={() => payBy('upi')}>
                    {t('UPI')}
                  </IonButton>
                  <IonButton className="fk-khata" fill="outline" disabled={(!bill.lines.length && !pending) || busy} onClick={khata} aria-label={t('Khata')}>
                    <IonIcon icon={bookOutline} slot="icon-only" />
                  </IonButton>
                </div>
              ) : (
              <IonButton className="pay-btn" disabled={!bill.lines.length || busy} onClick={() => setPaying(true)}>
                {busy ? <IonSpinner name="dots" /> : t('Pay {amount}', { amount: rupees(payable) })}
                {!busy && <IonIcon icon={arrowForward} slot="end" />}
              </IonButton>
              )}
            </div>
          </IonToolbar>
        </IonFooter>
      )}

      <PaySheet
        isOpen={paying}
        amount={payable}
        upi={upi}
        qrNote={profile.name}
        requireFull={walkIn}
        startMode={keysOn ? payMode : undefined}
        allowPayLater={!walkIn}
        onClose={() => setPaying(false)}
        onConfirm={finish}
      />
      <BarcodeScanner
        isOpen={scanning}
        continuous
        title={t('Scan items')}
        onClose={() => setScanning(false)}
        onScan={(code) => {
          void scanToBill(code);
          return true;
        }}
      />
      <CreditPaySheet isOpen={creditPick} onClose={() => setCreditPick(false)} businessId={actor.businessId} customerId={bill.billTo?.customerId} onPick={(n, left) => setCreditUse({ noteId: n.id, number: n.number, left })} />
      <CustomerPicker
        isOpen={picker}
        onClose={() => {
          setPicker(false);
          setKhataPick(false);
        }}
        onPick={(party, customer) => {
          patch({ billTo: party, shipTo: null });
          if (khataPick && party.customerId) setPaying(true);
          void repriceLines(bill.lines, customer?.priceLevel ?? 'retail', customer?.itemPrices).then((lines) => patch({ lines }));
        }}
      />
      <LineEditor
        saveNew={editing?.saveNew}
        level={level}
        custom={custom}
        line={editing?.line ?? null}
        isNew={editing?.isNew ?? false}
        noTax={bill.taxMode === 'none'}
        onClose={() => setEditing(null)}
        onSave={(line) => {
          patch((cur) => ({ lines: cur.lines.some((l) => l.id === line.id) ? cur.lines.map((l) => (l.id === line.id ? line : l)) : addOrMerge(cur.lines, line) }));
          setEditing(null);
        }}
        onDelete={(lineId) => {
          patch((cur) => ({ lines: cur.lines.filter((l) => l.id !== lineId) }));
          setEditing(null);
        }}
      />
    </IonPage>
  );
}
