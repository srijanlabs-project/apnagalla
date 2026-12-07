import { ensureCategoryPath } from './categories';
import type { BusinessSettings, Category, Item } from './db';
import { withPriceHistory } from './pricing';
import { newId, putRecord, type Actor } from './repo';
import type { StarterRow, StarterTab } from './starterKeys';

/*
 * Setting up counter keys: which items are on the keys, their order and short names, new items made
 * from the keys screen, and the ready-made keys for the shop type. Items carry the marks, so every
 * phone of the shop shows the same keys (staff who may edit items can set them up too).
 */

/** Only the marked items are keys: once the owner chose so, or as soon as any item is marked. */
export function keysChosen(settings: Pick<BusinessSettings, 'keysChosen'>, items: Item[], groups: Item[]): boolean {
  if (settings.keysChosen !== undefined) return settings.keysChosen;
  return items.some((i) => i.counterKey === true) || groups.some((g) => g.counterKey === true);
}

/** The shop has not set up its keys yet (nothing marked, and "show all my items" not chosen). */
export function needsSetup(settings: Pick<BusinessSettings, 'keysChosen'>, items: Item[], groups: Item[]): boolean {
  return settings.keysChosen !== false && !items.some((i) => i.counterKey === true) && !groups.some((g) => g.counterKey === true);
}

const write = (actor: Actor, it: Item, patch: Partial<Item>) => putRecord('items', actor, { ...it, ...patch });

/** Puts items (or groups, whose versions follow) on the keys, in a tab when one is given. */
export async function putOnKeys(actor: Actor, list: Item[], categoryId?: string | null): Promise<void> {
  for (const it of list) await write(actor, it, { counterKey: true, ...(categoryId ? { categoryId } : {}) });
}

/** Takes a key off: the item, or a group with all its versions. */
export async function takeOffKeys(actor: Actor, list: Item[]): Promise<void> {
  for (const it of list) await write(actor, it, { counterKey: false });
}

export async function setKeyName(actor: Actor, it: Item, name: string): Promise<void> {
  await write(actor, it, { keyName: name.trim() || undefined });
}

export async function moveToTab(actor: Actor, list: Item[], categoryId: string | null): Promise<void> {
  for (const it of list) await write(actor, it, { categoryId, keyOrder: undefined });
}

export async function setPinned(actor: Actor, list: Item[], pinned: boolean): Promise<void> {
  for (const it of list) await write(actor, it, { pinned });
}

export async function setPrice(actor: Actor, it: Item, rate: number): Promise<void> {
  await putRecord('items', actor, withPriceHistory(it, { ...it, rate: Math.round(rate) }, actor.userName));
}

/** Saves the shop's own order of the keys in a tab. */
export async function saveOrder(actor: Actor, byId: Map<string, Item>, orders: { id: string; order: number }[]): Promise<void> {
  for (const { id, order } of orders) {
    const it = byId.get(id);
    if (it && it.keyOrder !== order) await write(actor, it, { keyOrder: order });
  }
}

export interface NewKey {
  name: string;
  unit: string;
  /** Paise. Used when there are no versions. */
  rate: number;
  photo?: string;
  versions: { label: string; rate: number }[];
  categoryId: string | null;
  taxPct: number;
}

/** A new item from the keys screen: a plain item, or a group with its versions; all on the keys. */
export async function newKeyItem(actor: Actor, k: NewKey): Promise<Item> {
  const name = k.name.trim();
  const shared = { unit: k.unit, rateIncludesTax: true, taxPct: k.taxPct, categoryId: k.categoryId, counterKey: true as const, ...(k.photo ? { photo: k.photo } : {}) };
  const versions = k.versions.filter((v) => v.label.trim() && v.rate > 0);
  if (!versions.length) return putRecord('items', actor, { id: newId(), name, rate: k.rate, ...shared } as Item);
  const parent = await putRecord('items', actor, { id: newId(), name, rate: versions[0]!.rate, hasVariants: true, ...shared } as Item);
  for (const v of versions) {
    const label = v.label.trim();
    await putRecord('items', actor, { id: newId(), name: `${name} · ${label}`, variantOf: parent.id, variantLabel: label, rate: v.rate, ...shared, hasVariants: false } as Item);
  }
  return parent;
}

const norm = (s: string) => s.trim().toLowerCase();

/** Rows of a ready-made tab as items to make: groups have versions. Prices in rupees. */
export function starterItems(row: StarterRow): { name: string; unit: string; rate?: number; versions?: [string, number][] } {
  const [name, price, unit] = row;
  return Array.isArray(price) ? { name, unit: unit ?? 'pcs', versions: price } : { name, unit: unit ?? 'pcs', rate: price };
}

/**
 * Adds the chosen ready-made tabs. A tab becomes a category; an item whose name the shop already has
 * is put on the keys instead of made again. `prices` holds changed prices (paise) by "name" or
 * "name · version". Returns how many items were made and how many already there were marked.
 */
export async function addStarter(
  actor: Actor,
  cats: Category[],
  tabs: StarterTab[],
  prices: Map<string, number>,
  existing: Item[],
  taxPct: number,
): Promise<{ made: number; marked: number }> {
  const byName = new Map(existing.filter((i) => !i.deleted).map((i) => [norm(i.name), i]));
  let made = 0;
  let marked = 0;
  const catList = [...cats];
  for (const tab of tabs) {
    // Categories are the owner's; staff add the items without a tab.
    const categoryId = actor.role === 'owner' ? await ensureCategoryPath(actor, catList, tab.tab) : null;
    for (const row of tab.rows) {
      const s = starterItems(row);
      const have = byName.get(norm(s.name));
      if (have) {
        await write(actor, have, { counterKey: true });
        marked++;
        continue;
      }
      const price = (key: string, rupees: number) => prices.get(key) ?? Math.round(rupees * 100);
      await newKeyItem(actor, {
        name: s.name,
        unit: s.unit,
        rate: s.rate != null ? price(s.name, s.rate) : 0,
        versions: (s.versions ?? []).map(([label, r]) => ({ label, rate: price(`${s.name} · ${label}`, r) })),
        categoryId,
        taxPct,
      });
      made += s.versions?.length ?? 1;
    }
  }
  return { made, marked };
}

/** CSV of the shop's keys (for checking or editing in Excel, then importing back). */
export function keysCsv(items: Item[], parents: Map<string, Item>, cats: Category[]): string {
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [['Name', 'Version of', 'Price', 'Unit', 'Category', 'Counter key'].join(',')];
  for (const it of items) {
    const p = it.variantOf ? parents.get(it.variantOf) : undefined;
    const name = p ? (it.variantLabel ?? it.name) : it.name;
    rows.push([name, p?.name ?? '', (it.rate / 100).toFixed(2).replace(/\.00$/, ''), it.unit, catName.get(it.categoryId ?? p?.categoryId ?? '') ?? '', 'Yes'].map((v) => esc(String(v))).join(','));
  }
  return rows.join('\n');
}
