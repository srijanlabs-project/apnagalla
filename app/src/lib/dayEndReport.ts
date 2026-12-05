import { todayISO } from '@invoice/shared';
import { rupees } from './format';
import { cashDay } from './cashbook';
import { dayOpened } from './dayEnd';
import { db, type PaymentEntry } from './db';
import type { CellValue, TableColumn } from './exportTable';
import { t } from './i18n';
import { modeLabel, moneyOf } from './ledger';
import { expenseLabel } from './purchases';
import { itemSales, purchaseData, REPORTS, salesData, type ReportContext } from './reports';
import { isLow, stockLevels, tracksStock } from './stock';

/**
 * The day-end report: one PDF for a business day, made when the counter is closed (or any time
 * later from the cash book). Each section reuses the same figures as the Reports screen.
 */

export interface ReportSection {
  heading: string;
  columns: TableColumn[];
  rows: CellValue[][];
  foot?: CellValue[][];
  note?: string;
}

export interface DayEndReport {
  date: string;
  title: string;
  subtitle: string[];
  sections: ReportSection[];
  /** Lines under the last section (opening not entered…). */
  notes: string[];
  fileBase: string;
  /** One line sent with the PDF on WhatsApp. */
  shareText: string;
  sales: number;
  bills: number;
}

/** Credit notes, advances, points, vouchers and buy-back settle a bill without money coming in. */
const ADJUSTMENTS: PaymentEntry['mode'][] = ['advance', 'creditnote', 'points', 'buyback', 'voucher'];
const signed = (p: PaymentEntry) => (p.kind === 'refund' ? -p.amount : p.amount);
const sumBy = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
const dmy = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
/** The local business date of an ISO time stamp. */
const localDay = (at: string) => todayISO(new Date(at));

export async function dayEndReport(businessId: string, date: string): Promise<DayEndReport> {
  const ctx: ReportContext = { businessId, from: date, to: date };
  const [sd, notesAll, profile, day, opened, levels, allItems, buys, expenses, sPays, suppliers, cancelled] = await Promise.all([
    salesData(ctx),
    db.creditNotes.where('businessId').equals(businessId).filter((n) => n.status === 'saved' && !n.deleted && n.date === date).toArray(),
    db.profiles.get(businessId),
    cashDay(businessId, date),
    dayOpened(businessId, date),
    stockLevels(businessId),
    db.items.where('businessId').equals(businessId).toArray(),
    purchaseData(ctx),
    db.expenses.where('businessId').equals(businessId).filter((e) => !e.deleted && e.date === date).toArray(),
    db.supplierPayments.where('businessId').equals(businessId).filter((p) => !p.deleted && !p.voidedAt && p.date === date).toArray(),
    db.suppliers.where('businessId').equals(businessId).toArray(),
    db.invoices.where('businessId').equals(businessId).filter((i) => i.status === 'cancelled' && !i.deleted).toArray(),
  ]);
  const { invoices, payments, ledger, allInvoices } = sd;
  const billOf = new Map(allInvoices.map((i) => [i.id, i]));
  const sections: ReportSection[] = [];

  /* 1. Day at a glance */
  const sales = sumBy(invoices, (i) => i.totals.grandTotal);
  const returns = sumBy(notesAll, (n) => n.totals.grandTotal);
  const discount = sumBy(invoices, (i) => i.totals.itemDiscount + i.totals.overallDiscount);
  const gst = sumBy(invoices, (i) => i.totals.taxTotal);
  const pendingOf = (id: string) => {
    const inv = billOf.get(id);
    return inv ? moneyOf(inv, ledger).pending : 0;
  };
  const udhaar = invoices.filter((i) => pendingOf(i.id) > 0);
  const udhaarTotal = sumBy(udhaar, (i) => pendingOf(i.id));
  const glance: CellValue[][] = [
    [t('Total sales'), rupees(sales)],
    [t('Bills'), String(invoices.length)],
    ...(invoices.length ? [[t('Average bill'), rupees(Math.round(sales / invoices.length))]] : []),
    ...(discount ? [[t('Discounts given'), rupees(discount)]] : []),
    ...(gst ? [[t('GST collected'), rupees(gst)]] : []),
    ...(returns ? [[t('Returns and credit notes'), rupees(returns)]] : []),
    ...(udhaarTotal ? [[t('Given on credit (udhaar)'), rupees(udhaarTotal)]] : []),
    [t('Cash in counter (expected)'), rupees(day.expected)],
    ...(day.close ? [[t('Cash counted'), rupees(day.close.counted)], [t('Difference'), diffText(day.close.difference)]] : []),
  ];
  sections.push({ heading: t('Day at a glance'), columns: [{ label: '' }, { label: '', kind: 'text', width: 'auto' }], rows: glance });

  /* 2. Money received by mode */
  const modes = [...new Set(payments.map((p) => p.mode))].sort((a, b) => Number(ADJUSTMENTS.includes(a)) - Number(ADJUSTMENTS.includes(b)) || a.localeCompare(b));
  if (modes.length) {
    const rows = modes.map((m) => {
      const ps = payments.filter((p) => p.mode === m);
      return [modeLabel(m), ps.length, sumBy(ps, signed)] as CellValue[];
    });
    const money = payments.filter((p) => !ADJUSTMENTS.includes(p.mode));
    sections.push({
      heading: t('Money received by mode'),
      columns: [{ label: t('Mode') }, { label: t('Entries'), kind: 'qty' }, { label: t('Amount'), kind: 'money' }],
      rows,
      foot: [[t('Total money received'), money.length, sumBy(money, signed)]],
      note: modes.some((m) => ADJUSTMENTS.includes(m)) ? t('Credit notes, advances, points and vouchers settle bills without new money, so they are not in the total.') : t('Refunds are taken off.'),
    });
  }

  /* 3. Counter cash */
  const cashIn = sumBy(day.cashIn, (l) => l.amount);
  const cashOut = sumBy(day.cashOut, (l) => l.amount);
  const counter: CellValue[][] = [
    // The cash book runs from the last closing; a morning count that differs is shown beside it, not hidden.
    [opened && opened.counted === day.opening ? t('Opening cash (counted by {name})', { name: opened.closedByName ?? '' }) : t('Opening cash'), day.opening],
    ...(opened && opened.counted !== day.opening ? [[t('Counted in the morning by {name}', { name: opened.closedByName ?? '' }), opened.counted] as CellValue[]] : []),
    [t('Cash in'), cashIn],
    [t('Cash out'), -cashOut],
    [t('Cash in counter (expected)'), day.expected],
    ...(day.close ? [[t('Cash counted'), day.close.counted] as CellValue[], [t('Difference'), day.close.difference] as CellValue[]] : []),
  ];
  sections.push({
    heading: t('Counter cash'),
    columns: [{ label: '' }, { label: t('Amount'), kind: 'money' }],
    rows: counter,
    note: day.close ? [t('Closed by {name}', { name: day.close.closedByName ?? '' }), day.close.note].filter(Boolean).join(' · ') : t('The day is not closed yet.'),
  });

  /* 4. Item-wise sales and stock left */
  const { by } = await itemSales(ctx);
  const itemOf = new Map(allItems.map((i) => [i.id, i]));
  const sold = [...by.entries()].sort(([, a], [, b]) => b.amount - a.amount);
  if (sold.length) {
    const rows = sold.map(([key, s]) => {
      const item = itemOf.get(key);
      const left = item && tracksStock(item) ? (levels.get(item.id) ?? 0) : null;
      const low = item && left != null && isLow(item, left);
      return [s.name, Math.round(s.qty * 1000) / 1000, s.unit, s.amount, left == null ? '' : `${Math.round(left * 1000) / 1000}${low ? ` · ${t('Low')}` : ''}`] as CellValue[];
    });
    sections.push({
      heading: t('Item-wise sales'),
      columns: [{ label: t('Item') }, { label: t('Quantity'), kind: 'qty' }, { label: t('Unit'), width: 'auto' }, { label: t('Sales'), kind: 'money' }, { label: t('Stock left'), width: 'auto' }],
      rows,
      foot: [[t('Total'), null, '', sumBy(rows, (r) => r[3] as number), '']],
      note: t('Amounts before tax, returns taken off. Stock left is as it stands now.'),
    });
  }

  /* 5. Purchases: item-wise like sales, then the bills */
  if (buys.length) {
    const bought = new Map<string, { name: string; unit: string; qty: number; amount: number; suppliers: Set<string> }>();
    for (const p of buys) {
      const sign = p.kind === 'return' ? -1 : 1;
      p.lines.forEach((l, idx) => {
        const item = l.itemId ? itemOf.get(l.itemId) : undefined;
        const key = l.itemId || `name:${l.name.toLowerCase()}`;
        const b = bought.get(key) ?? (bought.set(key, { name: item?.name ?? l.name, unit: item?.unit ?? l.unit, qty: 0, amount: 0, suppliers: new Set() }), bought.get(key)!);
        b.qty += sign * l.qty * (l.unitFactor ?? 1);
        b.amount += sign * (p.totals.lines[idx]?.taxable ?? Math.round(l.qty * l.rate));
        if (p.supplier?.name) b.suppliers.add(p.supplier.name);
      });
    }
    const itemRows = [...bought.values()]
      .sort((x, y) => y.amount - x.amount)
      .map((b) => [b.name, [...b.suppliers].join(', '), Math.round(b.qty * 1000) / 1000, b.unit, b.amount] as CellValue[]);
    sections.push({
      heading: t('Item-wise purchases'),
      columns: [{ label: t('Item') }, { label: t('Supplier') }, { label: t('Quantity'), kind: 'qty' }, { label: t('Unit'), width: 'auto' }, { label: t('Amount'), kind: 'money' }],
      rows: itemRows,
      foot: [[t('Total'), '', null, '', sumBy(itemRows, (r) => r[4] as number)]],
      note: t('Amounts before tax, returns to suppliers taken off.'),
    });
    const rows = buys.map((p) => [p.supplier?.name ?? '', p.supplierBillNo, p.kind === 'return' ? t('Return') : t('Purchase'), (p.kind === 'return' ? -1 : 1) * p.totals.grandTotal] as CellValue[]);
    sections.push({
      heading: t('Purchase bills'),
      columns: [{ label: t('Supplier') }, { label: t('Bill no.'), width: 'auto' }, { label: t('Type'), width: 'auto' }, { label: t('Amount'), kind: 'money' }],
      rows,
      foot: [[t('Total'), '', '', sumBy(rows, (r) => r[3] as number)]],
    });
  }

  /* 6. Returns and credit notes: issued today, and used today */
  const used = payments.filter((p) => p.mode === 'creditnote');
  if (notesAll.length || used.length) {
    const rows: CellValue[][] = [
      ...notesAll.map((n) => [t('Issued'), n.number, n.billTo?.name ?? '', t('Against {bill}', { bill: n.invoiceNumber }), n.totals.grandTotal] as CellValue[]),
      ...used.map((p) => [t('Used'), '', billOf.get(p.invoiceId ?? '')?.billTo?.name ?? '', t('On bill {bill}', { bill: billOf.get(p.invoiceId ?? '')?.number ?? '' }), p.amount] as CellValue[]),
    ];
    sections.push({
      heading: t('Returns and credit notes'),
      columns: [{ label: '', width: 'auto' }, { label: t('Number'), width: 'auto' }, { label: t('Customer') }, { label: t('Bill') }, { label: t('Amount'), kind: 'money' }],
      rows,
    });
  }

  /* 7. Cancelled bills (cancelled on this day) */
  const cancels = cancelled
    .map((i) => ({ i, h: [...i.history].reverse().find((h) => h.action === 'cancelled') }))
    .filter((x) => x.h && localDay(x.h.at) === date);
  if (cancels.length) {
    sections.push({
      heading: t('Cancelled bills'),
      columns: [{ label: t('Bill'), width: 'auto' }, { label: t('Bill date'), kind: 'date', width: 'auto' }, { label: t('Cancelled by') }, { label: t('Reason') }, { label: t('Amount'), kind: 'money' }],
      rows: cancels.map(({ i, h }) => [i.number, i.date, h!.byName ?? '', h!.detail ?? '', i.totals.grandTotal]),
    });
  }

  /* 8. Khata: udhaar given today, and khata money collected today */
  const collected = payments.filter((p) => !ADJUSTMENTS.includes(p.mode) && p.kind !== 'refund' && (!p.invoiceId || (billOf.get(p.invoiceId)?.date ?? date) < date));
  if (udhaar.length || collected.length) {
    const custName = async (id?: string | null) => (id ? ((await db.customers.get(id))?.name ?? '') : '');
    const rows: CellValue[][] = [
      ...udhaar.map((i) => [t('Given on credit'), i.billTo?.name ?? '', i.number, '', pendingOf(i.id)] as CellValue[]),
      ...(await Promise.all(
        collected.map(async (p) => {
          const bill = p.invoiceId ? billOf.get(p.invoiceId) : undefined;
          return [t('Collected'), bill?.billTo?.name || (await custName(p.customerId)), bill?.number ?? '', modeLabel(p.mode), p.amount] as CellValue[];
        }),
      )),
    ];
    sections.push({
      heading: t('Khata'),
      columns: [{ label: '', width: 'auto' }, { label: t('Customer') }, { label: t('Bill'), width: 'auto' }, { label: t('Mode'), width: 'auto' }, { label: t('Amount'), kind: 'money' }],
      rows,
      foot: [
        [t('Given on credit'), '', '', '', udhaarTotal],
        [t('Collected'), '', '', '', sumBy(collected, (p) => p.amount)],
      ],
    });
  }

  /* 9. Expenses and payments out */
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
  const outRows: CellValue[][] = [
    ...expenses.map((e) => [expenseLabel(e.category), e.paidTo || e.note || '', modeLabel(e.mode), e.amount] as CellValue[]),
    ...sPays.map((p) => [p.kind === 'refund' ? t('Refund from supplier') : t('Supplier payment'), supplierName.get(p.supplierId) ?? '', modeLabel(p.mode), p.kind === 'refund' ? -p.amount : p.amount] as CellValue[]),
    ...payments.filter((p) => p.kind === 'refund' && !ADJUSTMENTS.includes(p.mode)).map((p) => [t('Refund to customer'), billOf.get(p.invoiceId ?? '')?.billTo?.name ?? '', modeLabel(p.mode), p.amount] as CellValue[]),
  ];
  if (outRows.length) {
    sections.push({
      heading: t('Expenses and payments out'),
      columns: [{ label: t('What') }, { label: t('To') }, { label: t('Mode'), width: 'auto' }, { label: t('Amount'), kind: 'money' }],
      rows: outRows,
      foot: [[t('Total'), '', '', sumBy(outRows, (r) => r[3] as number)]],
    });
  }

  /* 10. Tax (the GST summary report for the day) */
  if (gst || returns) {
    const tax = await REPORTS.find((r) => r.id === 'gstSummary')!.run(ctx);
    if (tax.rows.length) sections.push({ heading: t('GST'), columns: tax.columns, rows: tax.rows, foot: tax.foot });
  }

  /* 11. Staff (only when more than one person billed) */
  if (new Set(invoices.map((i) => i.createdBy)).size > 1) {
    const st = await REPORTS.find((r) => r.id === 'staff')!.run(ctx);
    if (st.rows.length) sections.push({ heading: t('Staff-wise sales'), columns: st.columns, rows: st.rows, foot: st.foot });
  }

  const notes = [
    ...(!opened ? [t('Counter not opened in the morning: opening cash is taken from the last closing.')] : []),
    t('Made on {time}', { time: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) }),
  ];
  const upi = sumBy(payments.filter((p) => p.mode === 'upi'), signed);
  const cash = sumBy(payments.filter((p) => p.mode === 'cash'), signed);
  const store = profile?.name ?? '';
  return {
    date,
    title: t('Day-end report'),
    subtitle: [dmy(date), ...(opened ? [t('Opened by {name}', { name: opened.closedByName ?? '' })] : []), ...(day.close ? [t('Closed by {name}', { name: day.close.closedByName ?? '' })] : [])],
    sections,
    notes,
    fileBase: `Day-end ${store} ${dmy(date)}`,
    shareText: t('Day-end {date}: sales {sales}, cash {cash}, UPI {upi}', { date: dmy(date), sales: rupees(sales), cash: rupees(cash), upi: rupees(upi) }),
    sales,
    bills: invoices.length,
  };
}

function diffText(d: number): string {
  if (d === 0) return t('Matches');
  return d < 0 ? t('Short {amount}', { amount: rupees(-d) }) : t('Extra {amount}', { amount: rupees(d) });
}

/** Make the day's PDF and open the share sheet (WhatsApp…), or download it on a computer. */
export async function shareDayEndReport(businessId: string, date: string): Promise<'shared' | 'downloaded'> {
  const { sectionsToPdf, shareFile, safeName } = await import('./exportTable');
  const r = await dayEndReport(businessId, date);
  const { blob } = await sectionsToPdf(businessId, r);
  return shareFile(`${safeName(r.fileBase)}.pdf`, blob, r.shareText);
}
