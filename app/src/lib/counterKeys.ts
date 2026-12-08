import type { Category, DocLine, Item } from './db';
import { newId } from './repo';

/*
 * Counter keys (fast sale): New sale for a kirana-type counter. The shop's items become big keys,
 * one tab per category, 12 big keys a page (3 a row). Versions of one product (Amul / Mother Dairy milk, Lay's
 * ₹10 / ₹20) are one key that opens a small popup; the Top tab shows the best sellers directly.
 */

export const KEYS_PER_PAGE = 12;
export const TOP_KEYS = 11;

/** One key on the grid. */
export type CounterKey =
  | { kind: 'item'; item: Item }
  | { kind: 'family'; id: string; name: string; versions: Item[] }
  | { kind: 'amount' };

export interface CounterTab {
  id: string;
  name: string;
  /** Hue of the tab's keys (0–359). */
  hue: number;
}

export const TOP_TAB = 'top';
export const CALC_TAB = 'calc';
export const OTHER_TAB = 'other';

const HUES = [210, 35, 140, 0, 275, 175, 50, 320, 95, 190];

/** The top-level category an item sits under (its own, or its group's for a version). */
function topCategory(id: string | null | undefined, byId: Map<string, Category>): string | null {
  let c = id ? byId.get(id) : undefined;
  for (let i = 0; c?.parentId && byId.has(c.parentId) && i < 5; i++) c = byId.get(c.parentId);
  return c?.id ?? null;
}

/** Item → its top-level category id (or null), using the group's category for a version without one. */
export function categoryOfItems(items: Item[], parents: Map<string, Item>, cats: Category[]): Map<string, string | null> {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const out = new Map<string, string | null>();
  for (const it of items) out.set(it.id, topCategory(it.categoryId ?? (it.variantOf ? parents.get(it.variantOf)?.categoryId : null), byId));
  return out;
}

/** Tabs: Top, Calculator, each category that has items (most sold first), then Others. */
export function counterTabs(items: Item[], cats: Category[], catOf: Map<string, string | null>, counts: Map<string, number>, labels: { top: string; calc: string; other: string; all: string }, allCats = false): CounterTab[] {
  const sold = new Map<string, number>();
  let other = false;
  for (const it of items) {
    const c = catOf.get(it.id) ?? null;
    if (!c) other = true;
    else sold.set(c, (sold.get(c) ?? 0) + (counts.get(it.id) ?? 0));
  }
  // Editing keys: every top-level category is a tab (a new one starts empty).
  if (allCats) for (const c of cats) if (!c.parentId && !sold.has(c.id)) sold.set(c.id, -1);
  const used = cats.filter((c) => sold.has(c.id)).sort((a, b) => sold.get(b.id)! - sold.get(a.id)! || a.name.localeCompare(b.name));
  const tabs: CounterTab[] = [
    { id: TOP_TAB, name: labels.top, hue: 150 },
    { id: CALC_TAB, name: labels.calc, hue: 150 },
    ...used.map((c, i) => ({ id: c.id, name: c.name, hue: HUES[i % HUES.length]! })),
  ];
  // Items with no category: "Others"; when the shop has no categories at all, "All items".
  if (other) tabs.push({ id: OTHER_TAB, name: used.length ? labels.other : labels.all, hue: 200 });
  return tabs;
}

const rank = (counts: Map<string, number>) => (a: Item, b: Item) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name);
const byOrder = (a?: number, b?: number) => (a ?? 1e9) - (b ?? 1e9);

/** Keys of one tab: versions of a product folded into one key; the ₹ Amount key last. */
export function keysForTab(tab: string, items: Item[], parents: Map<string, Item>, catOf: Map<string, string | null>, counts: Map<string, number>): CounterKey[] {
  if (tab === TOP_TAB) return [...[...items].sort(rank(counts)).slice(0, TOP_KEYS).map((item) => ({ kind: 'item' as const, item })), { kind: 'amount' }];
  const mine = items.filter((it) => (catOf.get(it.id) ?? OTHER_TAB) === tab);
  const fams = new Map<string, Item[]>();
  for (const it of mine) if (it.variantOf) fams.set(it.variantOf, [...(fams.get(it.variantOf) ?? []), it]);
  const sold = (list: Item[]) => list.reduce((a, it) => a + (counts.get(it.id) ?? 0), 0);
  const keys: { key: CounterKey; sold: number; pinned: boolean; name: string; order?: number }[] = [];
  const done = new Set<string>();
  for (const it of mine) {
    const fam = it.variantOf ? fams.get(it.variantOf)! : null;
    if (fam && fam.length > 1) {
      if (done.has(it.variantOf!)) continue;
      done.add(it.variantOf!);
      const parent = parents.get(it.variantOf!);
      const name = parent?.keyName || parent?.name || it.name;
      const versions = [...fam].sort((a, b) => a.rate - b.rate || versionLabel(a, parents).localeCompare(versionLabel(b, parents)));
      keys.push({ key: { kind: 'family', id: it.variantOf!, name, versions }, sold: sold(fam), pinned: !!parent?.pinned || fam.some((v) => v.pinned), name, order: parent?.keyOrder });
    } else keys.push({ key: { kind: 'item', item: it }, sold: counts.get(it.id) ?? 0, pinned: !!it.pinned, name: it.name, order: it.keyOrder });
  }
  // The shop's own order first (once a key was moved), then pinned, then most sold.
  keys.sort((a, b) => byOrder(a.order, b.order) || Number(b.pinned) - Number(a.pinned) || b.sold - a.sold || a.name.localeCompare(b.name));
  return [...keys.map((k) => k.key), { kind: 'amount' }];
}

/** "Amul" for a version of "Milk 500ml"; its own name otherwise. */
export function versionLabel(it: Item, parents: Map<string, Item>): string {
  if (it.variantLabel) return it.variantLabel;
  const p = it.variantOf ? parents.get(it.variantOf) : undefined;
  return p && it.name.startsWith(`${p.name} · `) ? it.name.slice(p.name.length + 3) : it.name;
}

export function pageCount(keys: number): number {
  return Math.max(1, Math.ceil(keys / KEYS_PER_PAGE));
}

/** Units sold by weight or volume: the key asks how much (250 g, ½ kg…) or for a rupee amount. */
const LOOSE_UNITS: Record<string, number[]> = {
  kg: [0.25, 0.5, 1, 2],
  kgs: [0.25, 0.5, 1, 2],
  g: [100, 250, 500, 1000],
  gm: [100, 250, 500, 1000],
  gms: [100, 250, 500, 1000],
  gram: [100, 250, 500, 1000],
  l: [0.25, 0.5, 1, 2],
  ltr: [0.25, 0.5, 1, 2],
  litre: [0.25, 0.5, 1, 2],
  liter: [0.25, 0.5, 1, 2],
  ml: [100, 250, 500, 1000],
};
export function looseSteps(unit: string): number[] | null {
  return LOOSE_UNITS[unit.trim().toLowerCase()] ?? null;
}

/*
 * Calculator tab: the shopkeeper types amounts; each "+" puts "Item 1 ₹33" on the bill.
 * "10×2" is 2 of ₹10. Amounts are in rupees as typed; lines are in paise.
 */
export function parseCalc(entry: string): { rate: number; qty: number } | null {
  const m = /^(\d+(?:\.\d{0,2})?)(?:[×x*](\d+(?:\.\d+)?))?$/.exec(entry.trim());
  if (!m) return null;
  const rate = Math.round(Number(m[1]) * 100);
  const qty = m[2] ? Number(m[2]) : 1;
  return rate > 0 && qty > 0 ? { rate, qty } : null;
}

/** A bill line for an amount with no item ("Item 3", loose goods, a calculator total). */
export function amountLine(name: string, rate: number, qty = 1): DocLine {
  return { id: newId(), itemId: null, name, qty, unit: 'pcs', rate, rateIncludesTax: true, taxPct: 0, discount: null };
}

/*
 * Which items are keys. The shop either shows all its items (keysChosen false / not set up) or only
 * the ones it put on the keys (keysChosen true).
 */
export function onKeys(it: Item, parents: Map<string, Item>, chosen: boolean): boolean {
  const p = it.variantOf ? parents.get(it.variantOf) : undefined;
  // A version follows its group's mark once the group has one (the group is one key).
  const mark = p && p.counterKey !== undefined ? p.counterKey : it.counterKey;
  return chosen ? mark === true : mark !== false;
}

/** Shown on the key: the short name when there is one. */
export const keyLabel = (it: Pick<Item, 'name' | 'keyName'>) => it.keyName?.trim() || it.name;

/** Ids to give a new key order after moving key `from` to position `to` (orders 10, 20, 30…). */
export function reorderIds(ids: string[], from: number, to: number): { id: string; order: number }[] {
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved!);
  return next.map((id, i) => ({ id, order: (i + 1) * 10 }));
}

/** Id of the record that carries a key's mark, order and short name (the group for versions). */
export function keyId(k: CounterKey): string | null {
  return k.kind === 'item' ? k.item.id : k.kind === 'family' ? k.id : null;
}

/**
 * A swipe on the keys: the next or previous page of this tab, and past the last (first) page the next (previous) tab,
 * so a shopkeeper can flick through the categories. The Calculator has no keys to swipe on, so it is skipped.
 * `page` of the result is the page to open: 0, or a very big number for "the last page" (it is clamped later).
 */
export function swipeTo(tabIds: string[], current: string, page: number, pages: number, dir: 1 | -1): { tab: string; page: number } | null {
  if (dir > 0 && page < pages - 1) return { tab: current, page: page + 1 };
  if (dir < 0 && page > 0) return { tab: current, page: page - 1 };
  const ids = tabIds.filter((id) => id !== CALC_TAB);
  const i = ids.indexOf(current);
  const next = i < 0 ? undefined : ids[i + dir];
  return next ? { tab: next, page: dir > 0 ? 0 : Number.MAX_SAFE_INTEGER } : null;
}
