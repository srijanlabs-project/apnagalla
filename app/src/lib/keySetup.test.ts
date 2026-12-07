import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { addStarter, keysCsv, newKeyItem } from './keySetup';
import { ensureBusinessRecords, putRecord, type Actor } from './repo';
import { starterFor } from './starterKeys';

const owner: Actor = { businessId: 'b1', userId: 'u1', userName: 'Owner', role: 'owner' };

beforeEach(async () => {
  await db.delete();
  await db.open();
  await ensureBusinessRecords('b1', 'Test store');
});

describe('Setting up counter keys', () => {
  it('makes a new key with versions as one product', async () => {
    const p = await newKeyItem(owner, { name: 'Bread', unit: 'pcs', rate: 0, versions: [{ label: 'White', rate: 4500 }, { label: 'Brown', rate: 5500 }, { label: '', rate: 100 }], categoryId: null, taxPct: 5 });
    const all = await db.items.toArray();
    expect(p).toMatchObject({ hasVariants: true, counterKey: true });
    expect(all.filter((i) => i.variantOf === p.id).map((i) => [i.name, i.rate, i.rateIncludesTax])).toEqual(
      expect.arrayContaining([
        ['Bread · White', 4500, true],
        ['Bread · Brown', 5500, true],
      ]),
    );
    expect(all).toHaveLength(3);
    const plain = await newKeyItem(owner, { name: 'Matchbox', unit: 'pcs', rate: 200, versions: [], categoryId: null, taxPct: 0 });
    expect(plain).toMatchObject({ rate: 200, counterKey: true });
    expect(plain.hasVariants).toBeUndefined();
  });

  it('adds ready-made tabs, marking items the shop already has', async () => {
    const had = await putRecord('items', owner, { id: 'dolo', name: 'dolo 650 (strip)', unit: 'pcs', rate: 3000, rateIncludesTax: true, taxPct: 12 });
    const tabs = starterFor(['pharmacy'])!.tabs.slice(0, 1);
    const r = await addStarter(owner, [], tabs, new Map([['Crocin Advance (strip)', 3200]]), [had], 12);
    expect(r.marked).toBe(1);
    expect(r.made).toBe(tabs[0]!.rows.length - 1);
    const all = await db.items.toArray();
    expect(all.find((i) => i.id === 'dolo')).toMatchObject({ counterKey: true, rate: 3000 });
    expect(all.find((i) => i.name === 'Crocin Advance (strip)')).toMatchObject({ rate: 3200, counterKey: true, taxPct: 12 });
    const cat = (await db.categories.toArray()).find((c) => c.name === 'Fever & pain');
    expect(cat).toBeTruthy();
    expect(all.find((i) => i.name === 'Moov 50g')?.categoryId).toBe(cat!.id);
    // The keys export reads back as an import file.
    const csv = keysCsv(all.filter((i) => i.counterKey), new Map(), await db.categories.toArray());
    expect(csv.split('\n')[0]).toBe('Name,Version of,Price,Unit,Category,Counter key');
    expect(csv).toContain('Moov 50g,,185,pcs,Fever & pain,Yes');
  });
});
