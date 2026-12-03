import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { todayISO, type CatalogItemDto } from '@invoice/shared';
import { cashDay } from './cashbook';
import { db } from './db';
import { dayOpened } from './dayEnd';
import { demoPrice, pickProducts, removeDemo, seedDemo } from './demo';
import { ensureBusinessRecords, settingsOf, type Actor } from './repo';
import { stockLevels } from './stock';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };

const row = (i: number, category: string): CatalogItemDto => ({
  id: `kirana:${i}`,
  section: 'kirana',
  category,
  item: `Product ${i}`,
  brand: null,
  size: null,
  sizeUnit: null,
  sellUnit: 'pcs',
  hsn: '1006',
  gstPct: 5,
  otherNames: [],
  seq: i,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Gupta General Store');
  // The product list as the phone keeps it (the server isn't reachable in tests).
  await db.catalogItems.bulkPut(Array.from({ length: 40 }, (_, i) => row(i, ['Rice', 'Oil', 'Dal', 'Spices'][i % 4]!)));
});

describe('Sample shop', () => {
  it('picks products across categories with steady prices', () => {
    const picked = pickProducts(Array.from({ length: 40 }, (_, i) => row(i, ['Rice', 'Oil', 'Dal', 'Spices'][i % 4]!)), 8);
    expect(new Set(picked.map((r) => r.category)).size).toBe(4);
    expect(demoPrice(picked[0]!)).toBe(demoPrice(picked[0]!));
    expect(demoPrice(picked[0]!) % 500).toBe(0);
  });

  it('fills a working shop, and removes it all again', async () => {
    const state = await seedDemo(owner, 'kirana');
    const settings = await settingsOf('b1');
    expect(settings.demo?.items).toHaveLength(15);
    expect(settings.onlineStore).toMatchObject({ enabled: true });
    expect(settings.extras?.onlineStore).toBe(true);
    expect((await db.items.toArray()).every((i) => i.online && i.rate > 0)).toBe(true);
    expect(await db.upiIds.count()).toBe(1);
    expect(await db.customers.count()).toBe(3);
    expect(state.invoices).toHaveLength(4);
    expect(await dayOpened('b1')).toBeTruthy();
    const stock = await stockLevels('b1');
    expect([...stock.values()].some((q) => q > 0)).toBe(true);
    const day = await cashDay('b1', todayISO()); // local day (demo.at is UTC)
    expect(day.cashIn.length).toBeGreaterThan(0);
    await expect(seedDemo(owner, 'kirana')).rejects.toThrow();

    await removeDemo(owner);
    expect((await settingsOf('b1')).demo).toBeNull();
    expect((await settingsOf('b1')).onlineStore).toBeUndefined();
    expect((await db.items.toArray()).every((i) => i.deleted)).toBe(true);
    expect((await db.customers.toArray()).every((c) => c.deleted)).toBe(true);
    expect((await db.invoices.toArray()).every((i) => i.status === 'cancelled')).toBe(true);
    expect([...(await stockLevels('b1')).values()].every((q) => q === 0)).toBe(true);
  }, 30_000);
});
