import { parseCsv, type Cell } from '@invoice/shared';
import { checkGstin, checkHsn, normalizeIndianMobile, parseRupees, stateName } from '@invoice/shared';
import { INDIAN_STATES } from './format';
import { ensureCategoryPath } from './categories';
import { db, type Category, type Customer, type Item, type Supplier } from './db';
import { blankSupplier } from './purchases';
import { t } from './i18n';
import { newId, putRecord, type Actor } from './repo';
import { adjustStock, setOpeningStock, tracksStock } from './stock';

/*
 * Import items or customers from an Excel (.xlsx) or CSV file. Columns are found by their
 * heading (several spellings allowed, any order). Every row is checked and matched with existing
 * records first; the owner sees the preview and chooses to update or skip matching records.
 */

export type ImportKind = 'items' | 'customers' | 'suppliers';
export { parseCsv, type Cell };

interface Column {
  key: string;
  label: string;
  /** Headings that mean this column (lower-case, spaces/punctuation ignored). */
  names: string[];
  required?: boolean;
  example: string;
}

export const COLUMNS: Record<ImportKind, Column[]> = {
  items: [
    { key: 'name', label: 'Name', names: ['name', 'itemname', 'item', 'product', 'productname', 'itemdescription', 'particulars'], required: true, example: 'Asian Paints Apex 20L' },
    { key: 'price', label: 'Price', names: ['price', 'rate', 'sellingprice', 'saleprice', 'salesprice', 'salepriceinr', 'salepricewithouttax', 'mrpsaleprice'], required: true, example: '4500' },
    { key: 'unit', label: 'Unit', names: ['unit', 'uom', 'baseunit', 'primaryunit', 'unitname'], example: 'pcs' },
    { key: 'tax', label: 'GST %', names: ['gst', 'gst%', 'tax', 'tax%', 'gstrate', 'taxrate', 'taxrate%', 'gstrate%', 'taxpercent', 'gstpercent'], example: '18' },
    { key: 'incl', label: 'Price includes tax', names: ['priceincludestax', 'inclusive', 'incltax', 'taxinclusive', 'salepricetaxinclusive', 'inclusiveoftax', 'taxtype'], example: 'no' },
    { key: 'hsn', label: 'HSN', names: ['hsn', 'hsncode', 'sac', 'hsnsac', 'hsnsaccode'], example: '3209' },
    { key: 'category', label: 'Category', names: ['category', 'group', 'categorypath', 'itemcategory', 'itemgroup', 'stockgroup'], example: 'Paints > Exterior' },
    { key: 'code', label: 'Item code', names: ['code', 'itemcode', 'sku', 'productcode', 'partno'], example: 'AP-APX-20' },
    { key: 'barcode', label: 'Barcode', names: ['barcode', 'ean', 'upc'], example: '8901234567890' },
    { key: 'mrp', label: 'MRP', names: ['mrp'], example: '5600' },
    { key: 'cost', label: 'Purchase price', names: ['purchaseprice', 'cost', 'costprice', 'buyprice', 'purchasepriceinr', 'purchasepricewithouttax'], example: '3900' },
    { key: 'priced', label: 'Priced per', names: ['pricedper', 'priced', 'pricing'], example: 'unit' },
    { key: 'stock', label: 'Stock', names: ['stock', 'openingstock', 'qty', 'quantity', 'stockqty', 'closingstock', 'balanceqty', 'currentstockquantity', 'openingstockquantity', 'stockquantity', 'currentstock', 'qtyinstock', 'closingquantity'], example: '24' },
    { key: 'low', label: 'Low stock at', names: ['lowstockat', 'lowstock', 'reorderlevel', 'minstock', 'minimumstock', 'minimumstockquantity', 'minstockqty'], example: '5' },
    { key: 'description', label: 'Description', names: ['description', 'details'], example: '' },
    { key: 'versionOf', label: 'Version of', names: ['versionof', 'variantof', 'parentitem', 'productgroup'], example: '' },
    { key: 'counterKey', label: 'Counter key', names: ['counterkey', 'counterkeys', 'fastsale', 'fastselling', 'onkeys', 'onkey'], example: 'Yes' },
  ],
  customers: [
    { key: 'name', label: 'Name', names: ['name', 'customer', 'customername', 'party', 'partyname'], required: true, example: 'Patel Traders' },
    { key: 'mobile', label: 'Mobile', names: ['mobile', 'phone', 'mobileno', 'phoneno', 'contact', 'mobilenumber', 'contactno', 'phonenumber', 'contactnumber'], example: '9876543210' },
    { key: 'gstin', label: 'GSTIN', names: ['gstin', 'gst', 'gstno', 'gstnumber', 'gstinno', 'gstinuin'], example: '24AABCP1234K1ZP' },
    { key: 'email', label: 'Email', names: ['email', 'emailid'], example: '' },
    { key: 'line1', label: 'Address line 1', names: ['addressline1', 'address', 'address1', 'billingaddress'], example: '12 Station Road' },
    { key: 'line2', label: 'Address line 2', names: ['addressline2', 'address2', 'area'], example: '' },
    { key: 'city', label: 'City', names: ['city', 'town'], example: 'Ahmedabad' },
    { key: 'state', label: 'State', names: ['state'], example: 'Gujarat' },
    { key: 'pin', label: 'PIN', names: ['pin', 'pincode', 'zip', 'postalcode'], example: '380001' },
    { key: 'opening', label: 'Opening balance', names: ['openingbalance', 'opening', 'balance', 'due', 'outstanding', 'receivablebalance', 'currentbalance', 'closingbalance', 'netbalance', 'youllget', 'youwillget', 'tocollect', 'receivable', 'totalreceivable'], example: '0' },
    // Khatabook / Vyapar: money the shop owes this party (counted against the balance).
    { key: 'give', label: 'You will give', names: ['payablebalance', 'youllgive', 'youwillgive', 'payable', 'togive', 'advancereceived'], example: '' },
  ],
  suppliers: [
    { key: 'name', label: 'Name', names: ['name', 'supplier', 'suppliername', 'party', 'partyname', 'vendor', 'vendorname'], required: true, example: 'Shree Traders' },
    { key: 'mobile', label: 'Mobile', names: ['mobile', 'phone', 'mobileno', 'phoneno', 'contact', 'mobilenumber', 'contactno', 'phonenumber', 'contactnumber'], example: '9876543210' },
    { key: 'gstin', label: 'GSTIN', names: ['gstin', 'gst', 'gstno', 'gstnumber', 'gstinno', 'gstinuin'], example: '24AAACS1234A1Z5' },
    { key: 'email', label: 'Email', names: ['email', 'emailid'], example: '' },
    { key: 'line1', label: 'Address line 1', names: ['addressline1', 'address', 'address1', 'billingaddress'], example: 'GIDC Estate' },
    { key: 'line2', label: 'Address line 2', names: ['addressline2', 'address2', 'area'], example: '' },
    { key: 'city', label: 'City', names: ['city', 'town'], example: 'Surat' },
    { key: 'state', label: 'State', names: ['state'], example: 'Gujarat' },
    { key: 'pin', label: 'PIN', names: ['pin', 'pincode', 'zip', 'postalcode'], example: '395010' },
    { key: 'opening', label: 'Opening balance (you owe)', names: ['openingbalance', 'opening', 'balance', 'due', 'outstanding', 'payablebalance', 'currentbalance', 'closingbalance', 'netbalance', 'youllgive', 'youwillgive', 'topay', 'payable', 'totalpayable'], example: '0' },
    // Money the supplier owes the shop (an advance paid to them).
    { key: 'get', label: 'You will get', names: ['receivablebalance', 'youllget', 'youwillget', 'receivable', 'toget', 'advancepaid'], example: '' },
  ],
};

export const MAX_IMPORT_ROWS = 5000;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, '');

/** Template file (CSV, opens in Excel): headings plus one example row. */
export function templateCsv(kind: ImportKind): string {
  const cols = COLUMNS[kind];
  return [cols.map((c) => c.label), cols.map((c) => c.example)].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Reads a .csv file, or a sheet of an .xlsx: the first of `sheetNames` the workbook has, else its
 * first sheet.
 */
export async function readRows(file: File, sheetNames: string[] = []): Promise<Cell[][]> {
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') return parseCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error(t('Choose an Excel (.xlsx) or CSV file. Older .xls files: open in Excel and "Save as" .xlsx.'));
  const { readSheet } = await import('read-excel-file/browser');
  for (const name of sheetNames) {
    try {
      return (await readSheet(file, name)) as Cell[][];
    } catch {
      // not in this workbook: try the next name
    }
  }
  return (await readSheet(file)) as Cell[][];
}

const text = (v: Cell | undefined): string => (v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim());
const money = (v: Cell | undefined): number | null | 'bad' => {
  const s = text(v);
  if (!s) return null;
  if (typeof v === 'number') return Math.round(v * 100);
  return parseRupees(s) ?? 'bad';
};
/**
 * A balance as Vyapar, Khatabook and accounting sheets write it: "1,200.00", "₹1,200 Dr",
 * "1200 Cr", "(1200)", "-1200". Dr (or a plain positive number) = owed to the shop's side the
 * column describes; Cr, brackets or a minus sign = the other way.
 */
export function signedMoney(v: Cell | undefined): number | null | 'bad' {
  if (typeof v === 'number') return Math.round(v * 100);
  let s = text(v).replace(/₹|rs\.?|inr/gi, '').trim();
  if (!s) return null;
  let sign = 1;
  if (/\bcr\.?$/i.test(s)) sign = -1;
  s = s.replace(/\b(dr|cr)\.?$/i, '').trim();
  if (/^\(.*\)$/.test(s)) {
    sign = -sign;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    sign = -sign;
    s = s.slice(1);
  }
  const p = parseRupees(s.replace(/,/g, ''));
  return p == null ? 'bad' : sign * p;
}

const yes = (v: Cell | undefined) => /^(y|yes|true|1|incl|inclusive)$/i.test(text(v));

export interface PreviewRow<T> {
  /** Line number in the file (1 = headings). */
  line: number;
  name: string;
  errors: string[];
  /** The record as it would be saved (fields from the file only). */
  values: Partial<T>;
  categoryPath?: string;
  /** Items: the product this row is a version of ("Milk 500ml" for the "Amul" row). */
  versionOf?: string;
  /** Existing record this row matches, if any. */
  match?: T;
  /** Items: stock from the file (opening stock, or a count for an existing item). */
  stock?: number;
}

export interface Preview<T> {
  kind: ImportKind;
  rows: PreviewRow<T>[];
  /** Headings that were recognised, and ones that were not. */
  used: string[];
  ignored: string[];
  missing: string[];
}

/** Finds the columns, checks every row and matches it with existing records. */
export function buildPreview(kind: 'items', rows: Cell[][], existing: Item[]): Preview<Item>;
export function buildPreview(kind: 'customers', rows: Cell[][], existing: Customer[]): Preview<Customer>;
export function buildPreview(kind: 'suppliers', rows: Cell[][], existing: Supplier[]): Preview<Supplier>;
export function buildPreview(kind: ImportKind, rows: Cell[][], existing: (Item | Customer | Supplier)[]): Preview<Item | Customer | Supplier> {
  const cols = COLUMNS[kind];
  const headings = (rows[0] ?? []).map((h) => text(h));
  const index = new Map<string, number>();
  const ignored: string[] = [];
  headings.forEach((h, i) => {
    const col = cols.find((c) => c.names.includes(norm(h)) || norm(c.label) === norm(h));
    if (col && !index.has(col.key)) index.set(col.key, i);
    else if (h) ignored.push(h);
  });
  const missing = cols.filter((c) => c.required && !index.has(c.key)).map((c) => c.label);
  const get = (r: Cell[], key: string) => (index.has(key) ? r[index.get(key)!] : undefined);
  const body = rows.slice(1, MAX_IMPORT_ROWS + 1);
  const out: PreviewRow<Item | Customer | Supplier>[] = [];
  const seen = new Set<string>();

  body.forEach((r, i) => {
    const line = i + 2;
    const errors: string[] = [];
    let name = text(get(r, 'name'));
    if (!name) errors.push(t('Name is missing'));
    // A version ("Amul" of "Milk 500ml") is saved as "Milk 500ml · Amul" under its product.
    const versionOf = kind === 'items' ? text(get(r, 'versionOf')) || undefined : undefined;
    const label = name;
    if (versionOf && name) name = `${versionOf} · ${name}`;

    if (kind === 'items') {
      const values: Partial<Item> = { name };
      if (versionOf) values.variantLabel = label;
      const key_ = text(get(r, 'counterKey'));
      if (key_) values.counterKey = yes(get(r, 'counterKey'));
      const price = money(get(r, 'price'));
      if (price === 'bad' || price == null) errors.push(t('Price is missing or not a number'));
      else values.rate = price;
      const tax = text(get(r, 'tax')).replace('%', '');
      if (tax) {
        const n = Number(tax);
        if (!Number.isFinite(n) || n < 0 || n > 100) errors.push(t('GST % "{value}" is not a number', { value: tax }));
        else values.taxPct = n;
      }
      if (index.has('incl')) values.rateIncludesTax = yes(get(r, 'incl'));
      const unit = text(get(r, 'unit'));
      if (unit) values.unit = unit.slice(0, 10);
      const hsn = text(get(r, 'hsn')).replace(/\D/g, '');
      if (hsn) {
        if (checkHsn(hsn)) values.hsn = hsn;
        else errors.push(t('HSN "{value}" should be 4, 6 or 8 digits', { value: hsn }));
      }
      const code = text(get(r, 'code'));
      if (code) values.code = code.slice(0, 30);
      const barcode = text(get(r, 'barcode'));
      if (barcode) values.barcode = barcode;
      for (const [key, field] of [
        ['mrp', 'mrp'],
        ['cost', 'purchasePrice'],
      ] as const) {
        const m = money(get(r, key));
        if (m === 'bad') errors.push(key === 'mrp' ? t('MRP is not a number') : t('Purchase price is not a number'));
        else if (m != null) values[field] = m;
      }
      const priced = norm(text(get(r, 'priced')));
      if (priced) {
        const p = priced.includes('sqm') || priced.includes('sqmt') || priced.includes('squaremet') ? 'sqm' : priced.includes('rmt') || priced.includes('runningmet') ? 'rmt' : priced.includes('sq') ? 'sqft' : priced.includes('r') && priced.includes('ft') ? 'rft' : priced.includes('running') ? 'rft' : 'unit';
        values.pricing = p;
        if (p === 'sqft') values.unit = 'sq ft';
        if (p === 'rft') values.unit = 'rft';
        if (p === 'sqm') values.unit = 'sq m';
        if (p === 'rmt') values.unit = 'rmt';
      }
      const description = text(get(r, 'description'));
      if (description) values.description = description;
      let stock: number | undefined;
      for (const key of ['stock', 'low'] as const) {
        const raw = text(get(r, key)).replace(/,/g, '');
        if (!raw) continue;
        const n = Number(raw);
        if (!Number.isFinite(n) || (key === 'low' && n < 0)) errors.push(key === 'stock' ? t('Stock "{value}" is not a number', { value: raw }) : t('Low stock "{value}" is not a number', { value: raw }));
        else if (key === 'stock') stock = n;
        else values.lowStock = n;
      }

      const items = existing as Item[];
      const match =
        (values.barcode && items.find((x) => x.barcode === values.barcode)) ||
        (values.code && items.find((x) => x.code?.toLowerCase() === values.code!.toLowerCase())) ||
        items.find((x) => x.name.toLowerCase() === name.toLowerCase()) ||
        undefined;
      const key = (values.barcode || values.code || name).toLowerCase();
      if (name && seen.has(key)) errors.push(t('Same item appears earlier in the file'));
      seen.add(key);
      out.push({ line, name, errors, values, categoryPath: text(get(r, 'category')) || undefined, versionOf, match, stock });
    } else {
      const values: Partial<Customer> = { name };
      const mobile = text(get(r, 'mobile'));
      if (mobile) {
        const m = normalizeIndianMobile(mobile);
        if (m) values.phone = m;
        else errors.push(t('Mobile "{value}" is not a 10-digit Indian number', { value: mobile }));
      }
      const gstin = text(get(r, 'gstin')).toUpperCase();
      let gstState: string | undefined;
      if (gstin) {
        const g = checkGstin(gstin);
        if (g.ok) {
          values.taxId = g.gstin;
          gstState = stateName(g.stateCode);
        } else errors.push(t('GSTIN: {problem}', { problem: g.message }));
      }
      const email = text(get(r, 'email'));
      if (email) {
        if (/^\S+@\S+\.\S+$/.test(email)) values.email = email;
        else errors.push(t('Email "{value}" looks wrong', { value: email }));
      }
      const stateRaw = text(get(r, 'state'));
      const state = INDIAN_STATES.find((s) => s.toLowerCase() === stateRaw.toLowerCase()) ?? (stateRaw ? undefined : gstState);
      if (stateRaw && !state) errors.push(t('State "{value}" is not an Indian state name', { value: stateRaw }));
      const address = { line1: text(get(r, 'line1')) || undefined, line2: text(get(r, 'line2')) || undefined, city: text(get(r, 'city')) || undefined, state, pin: text(get(r, 'pin')) || undefined };
      if (Object.values(address).some(Boolean)) values.billingAddress = address;
      const opening = signedMoney(get(r, 'opening'));
      const other = signedMoney(get(r, kind === 'suppliers' ? 'get' : 'give'));
      if (opening === 'bad' || other === 'bad') errors.push(t('Opening balance is not a number'));
      else if (opening != null || other != null) values.openingBalance = (opening ?? 0) - (other ?? 0);

      const customers = existing as (Customer | Supplier)[];
      const match =
        (values.phone && customers.find((x) => x.phone === values.phone)) ||
        (values.taxId && customers.find((x) => x.taxId === values.taxId)) ||
        customers.find((x) => x.name.toLowerCase() === name.toLowerCase()) ||
        undefined;
      const key = (values.phone || values.taxId || name).toLowerCase();
      if (name && seen.has(key)) errors.push(kind === 'suppliers' ? t('Same supplier appears earlier in the file') : t('Same customer appears earlier in the file'));
      seen.add(key);
      out.push({ line, name, errors, values, match });
    }
  });

  return { kind, rows: out, used: headings.filter((h) => h && !ignored.includes(h)), ignored, missing };
}

export interface ImportResult {
  added: number;
  updated: number;
  skipped: number;
  failed: number;
}

/**
 * Saves the rows without errors. Matching records are updated (only the fields the file has) or
 * skipped, as the owner chose. Categories are created from paths like "Paints > Exterior".
 */
export async function applyImport(
  actor: Actor,
  preview: Preview<Item> | Preview<Customer> | Preview<Supplier>,
  onMatch: 'update' | 'skip',
  defaults: { unit: string; taxPct: number },
  progress?: (done: number) => void,
): Promise<ImportResult> {
  if (actor.role !== 'owner') throw new Error(t('Only the owner can import'));
  const result: ImportResult = { added: 0, updated: 0, skipped: 0, failed: 0 };
  const cats: Category[] = await db.categories.where('businessId').equals(actor.businessId).filter((c) => !c.deleted).toArray();
  // Products of versions, by name (found, or made by this import).
  const groups = new Map<string, Item>();
  if (preview.kind === 'items' && (preview.rows as PreviewRow<Item>[]).some((r) => r.versionOf))
    for (const it of await db.items.where('businessId').equals(actor.businessId).filter((i) => !i.deleted).toArray()) groups.set(it.name.toLowerCase(), it);
  let n = 0;
  for (const row of preview.rows as PreviewRow<Item | Customer | Supplier>[]) {
    progress?.(++n);
    if (row.errors.length) {
      result.failed++;
      continue;
    }
    if (row.match && onMatch === 'skip') {
      result.skipped++;
      continue;
    }
    if (preview.kind === 'items') {
      const values = { ...(row.values as Partial<Item>) };
      if (row.categoryPath) values.categoryId = await ensureCategoryPath(actor, cats, row.categoryPath);
      const of = (row as PreviewRow<Item>).versionOf;
      if (of) {
        let group = groups.get(of.toLowerCase());
        // A plain item of that name stays as it is: its versions need a product of their own.
        if (group && !group.hasVariants) {
          result.failed++;
          continue;
        }
        if (!group) {
          group = await putRecord('items', actor, {
            id: newId(),
            name: of,
            unit: values.unit ?? defaults.unit,
            rate: values.rate ?? 0,
            rateIncludesTax: values.rateIncludesTax ?? false,
            taxPct: values.taxPct ?? defaults.taxPct,
            hasVariants: true,
            ...(values.categoryId ? { categoryId: values.categoryId } : {}),
            ...(values.counterKey !== undefined ? { counterKey: values.counterKey } : {}),
          } as Item);
          groups.set(of.toLowerCase(), group);
        }
        values.variantOf = group.id;
      }
      const base: Item = (row.match as Item | undefined) ?? {
        id: newId(),
        businessId: actor.businessId,
        createdAt: '',
        updatedAt: '',
        updatedBy: '',
        name: '',
        unit: defaults.unit,
        rate: 0,
        rateIncludesTax: false,
        taxPct: defaults.taxPct,
      };
      const saved = await putRecord('items', actor, { ...base, ...values });
      // Stock in the file: the opening stock of a new item, or the counted stock of an existing one.
      const stock = (row as PreviewRow<Item>).stock;
      if (stock != null && tracksStock(saved)) {
        if (row.match) await adjustStock(actor, saved, { kind: 'count', counted: stock, note: t('Excel import') });
        else if (stock !== 0) await setOpeningStock(actor, saved, stock);
      }
    } else if (preview.kind === 'suppliers') {
      const v = row.values as Partial<Customer>;
      const base: Supplier = (row.match as unknown as Supplier | undefined) ?? { ...blankSupplier(actor), name: '' };
      const address = v.billingAddress ? { ...base.address, ...Object.fromEntries(Object.entries(v.billingAddress).filter(([, x]) => x)) } : base.address;
      await putRecord('suppliers', actor, {
        ...base,
        name: v.name ?? base.name,
        phone: v.phone ?? base.phone,
        email: v.email ?? base.email,
        taxId: v.taxId ?? base.taxId,
        address,
        openingBalance: v.openingBalance ?? base.openingBalance,
      });
    } else {
      const values = row.values as Partial<Customer>;
      const base: Customer = (row.match as Customer | undefined) ?? {
        id: newId(),
        businessId: actor.businessId,
        createdAt: '',
        updatedAt: '',
        updatedBy: '',
        name: '',
        billingAddress: {},
        shippingAddress: null,
        openingBalance: 0,
      };
      const billingAddress = values.billingAddress ? { ...base.billingAddress, ...Object.fromEntries(Object.entries(values.billingAddress).filter(([, v]) => v)) } : base.billingAddress;
      await putRecord('customers', actor, { ...base, ...values, billingAddress });
    }
    row.match ? result.updated++ : result.added++;
  }
  return result;
}
