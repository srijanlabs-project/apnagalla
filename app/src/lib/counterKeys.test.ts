import { describe, expect, it } from 'vitest';
import type { Category, Item } from './db';
import { CALC_TAB, OTHER_TAB, TOP_TAB, amountLine, categoryOfItems, counterTabs, keyLabel, keysForTab, looseSteps, onKeys, parseCalc, reorderIds, swipeTo, versionLabel } from './counterKeys';
import { keysChosen, needsSetup, starterItems } from './keySetup';
import { starterFor } from './starterKeys';

const item = (id: string, name: string, rate: number, more: Partial<Item> = {}): Item => ({ id, businessId: 'b', name, unit: 'pcs', rate, rateIncludesTax: true, taxPct: 0, ...more }) as Item;
const cat = (id: string, name: string, parentId: string | null = null): Category => ({ id, businessId: 'b', name, parentId }) as Category;

const cats = [cat('dairy', 'Dairy'), cat('milk', 'Milk', 'dairy'), cat('snacks', 'Chips')];
const parent = item('p', 'Milk 500ml', 0, { hasVariants: true, categoryId: 'milk' });
const parents = new Map([['p', parent]]);
const items = [
  item('a', 'Milk 500ml · Amul', 3300, { variantOf: 'p', variantLabel: 'Amul' }),
  item('m', 'Milk 500ml · Mother Dairy', 3400, { variantOf: 'p', variantLabel: 'Mother Dairy' }),
  item('c', 'Amul curd', 3500, { categoryId: 'dairy' }),
  item('l', "Lay's", 1000, { categoryId: 'snacks' }),
  item('x', 'Matchbox', 200),
];
const labels = { top: 'Top', calc: 'Calculator', other: 'Others', all: 'All items' };

describe('Counter keys', () => {
  const catOf = categoryOfItems(items, parents, cats);
  const counts = new Map([['l', 9], ['a', 5], ['m', 2], ['c', 1]]);

  it('puts versions under their group’s top-level category', () => {
    expect(catOf.get('a')).toBe('dairy');
    expect(catOf.get('c')).toBe('dairy');
    expect(catOf.get('x')).toBeNull();
  });

  it('shows Top, Calculator, the categories by sales, then Others', () => {
    expect(counterTabs(items, cats, catOf, counts, labels).map((t) => t.id)).toEqual([TOP_TAB, CALC_TAB, 'snacks', 'dairy', OTHER_TAB]);
    const none = categoryOfItems(items, parents, []);
    expect(counterTabs(items, [], none, counts, labels).at(-1)).toMatchObject({ id: OTHER_TAB, name: 'All items' });
  });

  it('folds versions into one key, most sold first, ₹ Amount last', () => {
    const keys = keysForTab('dairy', items, parents, catOf, counts);
    expect(keys[0]).toMatchObject({ kind: 'family', name: 'Milk 500ml' });
    expect(keys[0]!.kind === 'family' && keys[0]!.versions.map((v) => versionLabel(v, parents))).toEqual(['Amul', 'Mother Dairy']);
    expect(keys[1]).toMatchObject({ kind: 'item', item: { id: 'c' } });
    expect(keys.at(-1)).toEqual({ kind: 'amount' });
  });

  it('Top lists single versions directly, best sellers first', () => {
    const keys = keysForTab(TOP_TAB, items, parents, catOf, counts);
    expect(keys.slice(0, 3).map((k) => (k.kind === 'item' ? k.item.id : k.kind))).toEqual(['l', 'a', 'm']);
  });

  it('reads calculator entries', () => {
    expect(parseCalc('33')).toEqual({ rate: 3300, qty: 1 });
    expect(parseCalc('10×2')).toEqual({ rate: 1000, qty: 2 });
    expect(parseCalc('12.5')).toEqual({ rate: 1250, qty: 1 });
    expect(parseCalc('0')).toBeNull();
    expect(parseCalc('')).toBeNull();
    expect(amountLine('Item 1', 3300)).toMatchObject({ itemId: null, name: 'Item 1', qty: 1, rate: 3300, taxPct: 0, rateIncludesTax: true });
  });

  it('asks how much for loose units only', () => {
    expect(looseSteps('kg')).toEqual([0.25, 0.5, 1, 2]);
    expect(looseSteps('pcs')).toBeNull();
  });

  it('shows only the marked items once the shop chose its keys', () => {
    const marked = { ...parent, counterKey: true };
    const ps = new Map([['p', marked]]);
    expect(onKeys(items[0]!, ps, true)).toBe(true); // a version follows its group
    expect(onKeys(items[2]!, ps, true)).toBe(false);
    expect(onKeys({ ...items[2]!, counterKey: true }, ps, true)).toBe(true);
    // All items: everything except what was taken off.
    expect(onKeys(items[2]!, parents, false)).toBe(true);
    expect(onKeys({ ...items[2]!, counterKey: false }, parents, false)).toBe(false);
    expect(onKeys(items[0]!, new Map([['p', { ...parent, counterKey: false }]]), false)).toBe(false);
    // Chosen as soon as anything is marked; setup until then (unless "show all" was picked).
    expect(keysChosen({}, items, [parent])).toBe(false);
    expect(keysChosen({}, items, [marked])).toBe(true);
    expect(keysChosen({ keysChosen: false }, items, [marked])).toBe(false);
    expect(needsSetup({}, items, [parent])).toBe(true);
    expect(needsSetup({ keysChosen: false }, items, [parent])).toBe(false);
    expect(needsSetup({}, [{ ...items[2]!, counterKey: true }], [])).toBe(false);
  });

  it('keeps the shop’s own order and short names', () => {
    const own = [item('c', 'Amul curd', 3500, { categoryId: 'dairy', keyOrder: 10 }), ...items.filter((i) => i.id !== 'c')];
    const keys = keysForTab('dairy', own, parents, categoryOfItems(own, parents, cats), counts);
    expect(keys[0]).toMatchObject({ kind: 'item', item: { id: 'c' } });
    expect(reorderIds(['a', 'b', 'c'], 2, 0)).toEqual([{ id: 'c', order: 10 }, { id: 'a', order: 20 }, { id: 'b', order: 30 }]);
    expect(keyLabel({ name: 'Amul butter 100g', keyName: 'Butter 100' })).toBe('Butter 100');
    expect(keyLabel({ name: 'Amul butter 100g', keyName: ' ' })).toBe('Amul butter 100g');
  });

  it('has ready-made keys for the shop type', () => {
    expect(starterFor(['pharmacy'])?.section).toBe('pharmacy');
    expect(starterFor(['acrylic', 'bakery'])?.section).toBe('bakery');
    expect(starterFor(['acrylic'])).toBeNull();
    expect(starterItems(['Sugar', 44, 'kg'])).toEqual({ name: 'Sugar', unit: 'kg', rate: 44 });
    expect(starterItems(['Bread', [['White', 45]]])).toEqual({ name: 'Bread', unit: 'pcs', versions: [['White', 45]] });
  });

  it('a swipe turns the page, then moves to the next or previous category (not the Calculator)', () => {
    const tabs = [TOP_TAB, CALC_TAB, 'dal', 'oil'];
    expect(swipeTo(tabs, 'dal', 0, 2, 1)).toEqual({ tab: 'dal', page: 1 });
    expect(swipeTo(tabs, 'dal', 1, 2, 1)).toEqual({ tab: 'oil', page: 0 });
    expect(swipeTo(tabs, 'dal', 0, 2, -1)).toEqual({ tab: TOP_TAB, page: Number.MAX_SAFE_INTEGER });
    expect(swipeTo(tabs, 'oil', 0, 1, 1)).toBeNull();
    expect(swipeTo(tabs, TOP_TAB, 0, 1, -1)).toBeNull();
  });
});
