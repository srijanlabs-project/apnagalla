import { todayISO, type CatalogItemDto, type CatalogSection } from '@invoice/shared';
import { api } from './api';
import { addItemFromCatalog, refreshCatalog } from './catalog';
import { cashDay, openDay } from './cashbook';
import { dayOpened } from './dayEnd';
import { db, type BusinessSettings, type Customer, type Item, type UpiId } from './db';
import { t } from './i18n';
import { blankSupplier, newPurchaseDraft, purchaseLineFromItem, savePurchase, supplierSnapshot, cancelPurchase } from './purchases';
import { cancelInvoice, deleteRecord, newId, newInvoiceDraft, putRecord, recordPayments, saveInvoice, settingsOf, voidPayment, type Actor } from './repo';
import { FEATURE_OF_EXTRA, currentPlan, hasFeature } from './plan';
import { presetFor } from './shopExtras';
import { setOpeningStock, voidStockMove } from './stock';

/**
 * "Try with a sample shop": fills a new account with a working shop of the chosen kind (logo, UPI
 * QR, online store, items from that product list with prices, customers, bills, a purchase and
 * stock, today opened), so a shopkeeper can see every flow. Everything made is listed in the
 * store's settings, so "Remove sample data" takes it all away again.
 */

export interface DemoState {
  section: CatalogSection;
  at: string;
  items: string[];
  categories: string[];
  customers: string[];
  suppliers: string[];
  invoices: string[];
  purchases: string[];
  stockMoves: string[];
  upiIds: string[];
  /** The logo was added by the sample shop (removed with it). */
  logo?: string;
  onlineStoreBefore: BusinessSettings['onlineStore'] | null;
  /** Tour steps the owner has opened. */
  done?: string[];
}

/** Shop types with a sample shop, in the order they are offered. */
export const DEMO_SECTIONS: CatalogSection[] = ['kirana', 'hardware', 'garments', 'bakery', 'fruits_veg', 'acrylic', 'pharmacy'];

/** Price range (₹) for each kind of shop: the product lists have no prices. */
const PRICE: Record<CatalogSection, [number, number]> = {
  kirana: [20, 450],
  hardware: [40, 1800],
  garments: [250, 1500],
  fruits_veg: [20, 160],
  acrylic: [150, 1200],
  bakery: [30, 650],
  pharmacy: [25, 450],
};

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** A steady sample price in paise (to the nearest ₹5). */
export function demoPrice(row: Pick<CatalogItemDto, 'id' | 'section'>): number {
  const [lo, hi] = PRICE[row.section] ?? [20, 500];
  return Math.round((lo + (hash(row.id) % (hi - lo))) / 5) * 5 * 100;
}

/** Up to `n` products spread over the list's categories (one from each in turn). */
export function pickProducts(rows: CatalogItemDto[], n = 15): CatalogItemDto[] {
  const byCat = new Map<string, CatalogItemDto[]>();
  for (const r of [...rows].sort((a, b) => a.category.localeCompare(b.category) || a.id.localeCompare(b.id))) {
    if (!byCat.has(r.category)) byCat.set(r.category, []);
    byCat.get(r.category)!.push(r);
  }
  const lists = [...byCat.values()];
  const out: CatalogItemDto[] = [];
  for (let i = 0; out.length < n && lists.some((l) => l.length > i); i++) for (const l of lists) if (l[i] && out.length < n) out.push(l[i]!);
  return out;
}

/** A round logo with the shop's initials (PNG data URL); none where there is no canvas (tests). */
export function initialsLogo(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    if (!g) return undefined;
    const letters =
      name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => [...w][0]!.toUpperCase())
        .join('') || 'AG';
    g.fillStyle = '#1b6b3a';
    g.beginPath();
    g.arc(128, 128, 124, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f5c518';
    g.font = 'bold 110px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(letters, 128, 136);
    return c.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

const slugFrom = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30) || 'my-shop';

async function freeSlug(businessId: string, name: string): Promise<string> {
  const base = slugFrom(name).padEnd(3, '0');
  for (const slug of [base, `${base}-${String(hash(businessId) % 10000).padStart(4, '0')}`]) {
    const free = await api
      .storeSlugFree(businessId, slug)
      .then((r) => r.free)
      .catch(() => true);
    if (free) return slug;
  }
  return `${base}-${Date.now().toString(36).slice(-5)}`;
}

const SAMPLE_CUSTOMERS = ['Sharma Ji', 'Hotel Raj', 'Priya Mehta'];

/** Fills the store with a sample shop of this kind. Needs the internet once (for the product list). */
export async function seedDemo(actor: Actor, section: CatalogSection): Promise<DemoState> {
  if (actor.role !== 'owner') throw new Error(t('Only the owner can do this'));
  const businessId = actor.businessId;
  let settings = await settingsOf(businessId);
  if (settings.demo) throw new Error(t('The sample shop is already set up'));
  const profile = await db.profiles.get(businessId);
  const today = todayISO();
  const state: DemoState = {
    section,
    at: new Date().toISOString(),
    items: [],
    categories: [],
    customers: [],
    suppliers: [],
    invoices: [],
    purchases: [],
    stockMoves: [],
    upiIds: [],
    onlineStoreBefore: settings.onlineStore ?? null,
  };

  // The shop's kind, its product list and the online store (only what the store's plan has).
  const sections = [...new Set([...(settings.catalogSections ?? []), section])];
  const plan = await currentPlan(businessId);
  const withStore = hasFeature(plan, 'onlineStore');
  const extras = { ...settings.extras, ...presetFor(settings, sections).extras, ...(withStore ? { onlineStore: true } : {}) };
  for (const [k, f] of Object.entries(FEATURE_OF_EXTRA)) {
    const key = k as keyof typeof extras;
    if (extras[key] && !settings.extras?.[key] && !hasFeature(plan, f)) delete extras[key];
  }
  const slug = withStore ? settings.onlineStore?.slug || (await freeSlug(businessId, profile?.name ?? 'my shop')) : '';
  settings = await putRecord('settings', actor, {
    ...settings,
    ...presetFor(settings, sections),
    catalogSections: sections,
    extras,
    ...(withStore ? { onlineStore: { ...settings.onlineStore, enabled: true, slug } } : {}),
    demo: state,
  });
  if ((await refreshCatalog(true)) < 0 && !(await db.catalogItems.where('section').equals(section).count())) {
    await putRecord('settings', actor, { ...settings, demo: null, onlineStore: state.onlineStoreBefore ?? undefined });
    throw new Error(t("Can't reach the server. Check your internet connection."));
  }

  // Items with prices, shown on the online store.
  const catsBefore = new Set((await db.categories.where('businessId').equals(businessId).toArray()).map((c) => c.id));
  const items: Item[] = [];
  for (const row of pickProducts(await db.catalogItems.where('section').equals(section).toArray())) {
    const rate = demoPrice(row);
    const made = await addItemFromCatalog(actor, row, { rate, purchasePrice: Math.round(rate * 0.8), rateIncludesTax: true, defaultTaxPct: settings.defaultTaxPct, units: settings.units });
    items.push(await putRecord('items', actor, { ...made, online: true, lowStock: 5, sample: true }));
  }
  state.items = items.map((i) => i.id);
  state.categories = (await db.categories.where('businessId').equals(businessId).toArray()).filter((c) => !catsBefore.has(c.id)).map((c) => c.id);

  // UPI (the QR on bills) and a logo, when the shop has none yet.
  if (!(await db.upiIds.where('businessId').equals(businessId).filter((u) => !u.deleted).count())) {
    const u = await putRecord('upiIds', actor, { id: newId(), upiId: 'sampleshop@upi', payeeName: profile?.name ?? t('Sample shop'), isDefault: true } as UpiId);
    state.upiIds.push(u.id);
  }
  const logo = !profile?.logo ? initialsLogo(profile?.name ?? '') : undefined;
  if (profile && logo) {
    await putRecord('profiles', actor, { ...profile, logo });
    state.logo = logo;
  }

  // Stock: a purchase from a supplier for half the items, opening stock for the rest (one runs low).
  const supplier = await putRecord('suppliers', actor, blankSupplier(actor, t('Sample wholesaler')));
  state.suppliers.push(supplier.id);
  const draft = await newPurchaseDraft(actor, { supplier });
  const bought = items.slice(0, Math.ceil(items.length / 2));
  const purchase = await savePurchase(actor, { ...draft, supplier: supplierSnapshot(supplier), date: today, lines: bought.map((it, i) => purchaseLineFromItem(it, 10 + (i % 3) * 10)) }, { finalize: true });
  state.purchases.push(purchase.id);
  for (const [i, it] of items.slice(bought.length).entries()) state.stockMoves.push((await setOpeningStock(actor, it, i === 0 ? 3 : 8 + (i % 4) * 4, today)).id);

  // Customers.
  const customers: Customer[] = [];
  for (const name of SAMPLE_CUSTOMERS) customers.push(await putRecord('customers', actor, { id: newId(), name, billingAddress: {}, openingBalance: 0, sample: true } as Customer));
  state.customers = customers.map((c) => c.id);

  // Today opened, so billing works straight away.
  if (!(await dayOpened(businessId, today))) {
    const opening = (await cashDay(businessId, today)).opening;
    await openDay(actor, today, opening, opening, t('Sample shop'));
  }

  // Bills: a cash sale, a UPI sale, udhaar and part-paid.
  const bills: { customer?: Customer; items: Item[]; pay?: { mode: 'cash' | 'upi'; share: number } }[] = [
    { items: items.slice(0, 3), pay: { mode: 'cash', share: 1 } },
    { customer: customers[0], items: items.slice(3, 5), pay: { mode: 'upi', share: 1 } },
    { customer: customers[1], items: items.slice(5, 9) },
    { customer: customers[2], items: items.slice(1, 4), pay: { mode: 'cash', share: 0.5 } },
  ];
  for (const b of bills) {
    if (!b.items.length) continue;
    const d = await newInvoiceDraft(actor);
    const inv = await saveInvoice(
      actor,
      {
        ...d,
        sample: true,
        date: today,
        billTo: b.customer ? { customerId: b.customer.id, name: b.customer.name, address: {} } : d.billTo,
        lines: b.items.map((it, i) => ({ id: newId(), itemId: it.id, name: it.name, qty: 1 + (i % 2), unit: it.unit, rate: it.rate, rateIncludesTax: it.rateIncludesTax, taxPct: it.taxPct, hsn: it.hsn })),
      },
      { finalize: true },
    );
    state.invoices.push(inv.id);
    if (b.pay) {
      const total = (await db.invoices.get(inv.id))!.totals.grandTotal;
      const amount = Math.round((total * b.pay.share) / 100) * 100 || total;
      if (amount > 0) await recordPayments(actor, inv.id, [{ mode: b.pay.mode, amount: Math.min(amount, total) }], { date: today });
    }
  }

  await putRecord('settings', actor, { ...(await settingsOf(businessId)), demo: state });
  return state;
}

/** Marks a tour step as seen. */
export async function demoStepDone(actor: Actor, step: string): Promise<void> {
  const s = await settingsOf(actor.businessId);
  if (!s.demo || s.demo.done?.includes(step)) return;
  await putRecord('settings', actor, { ...s, demo: { ...s.demo, done: [...(s.demo.done ?? []), step] } });
}

/**
 * Takes the sample shop away: its bills and purchase are cancelled (saved bills can't be deleted,
 * so their numbers stay used), payments and stock voided, items, customers and the rest deleted,
 * the logo and online store put back as they were.
 */
export async function removeDemo(actor: Actor): Promise<void> {
  if (actor.role !== 'owner') throw new Error(t('Only the owner can do this'));
  const settings = await settingsOf(actor.businessId);
  const d = settings.demo;
  if (!d) return;
  const reason = t('Sample data removed');
  for (const id of d.invoices) {
    const inv = await db.invoices.get(id);
    if (!inv || inv.status === 'cancelled') continue;
    for (const p of await db.payments.where('invoiceId').equals(id).filter((p) => !p.voidedAt && !p.deleted).toArray()) await voidPayment(actor, p.id, reason);
    await cancelInvoice(actor, id, reason);
  }
  for (const id of d.purchases) {
    const p = await db.purchases.get(id);
    if (p && p.status !== 'cancelled') await cancelPurchase(actor, id, reason);
  }
  for (const id of d.stockMoves) {
    const m = await db.stockMoves.get(id);
    if (m && !m.voidedAt) await voidStockMove(actor, id, reason);
  }
  const gone = async (table: 'items' | 'categories' | 'customers' | 'suppliers' | 'upiIds', ids: string[]) => {
    for (const id of ids) if ((await db.table(table).get(id)) && !(await db.table(table).get(id)).deleted) await deleteRecord(table, actor, id);
  };
  await gone('items', d.items);
  await gone('categories', d.categories);
  await gone('customers', d.customers);
  await gone('suppliers', d.suppliers);
  await gone('upiIds', d.upiIds);
  const profile = await db.profiles.get(actor.businessId);
  if (profile && d.logo && profile.logo === d.logo) await putRecord('profiles', actor, { ...profile, logo: undefined });
  await putRecord('settings', actor, { ...(await settingsOf(actor.businessId)), demo: null, onlineStore: d.onlineStoreBefore ?? undefined });
}
