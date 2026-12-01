import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type Database } from '../src/db/client';
import { CatalogService } from '../src/services/catalog';

let database: Database;
const dir = path.resolve(__dirname, '../catalog/starter');

beforeAll(async () => {
  database = await openDatabase({ pgliteDir: 'memory://' });
  await database.migrate(path.resolve(__dirname, '../drizzle'));
}, 60_000);
afterAll(() => database.close());

describe('starter product lists on a new server', () => {
  it('fills every empty section once, and never over what the team uploaded', async () => {
    const catalog = new CatalogService(database.db);
    // The team already uploaded its own garments list.
    await catalog.import({ section: 'garments', rows: [{ category: 'Shirts', item: 'Team shirt', sellUnit: 'pcs', otherNames: [] }], replace: false });

    const added = await catalog.loadStarter(dir);
    expect(added.kirana).toBeGreaterThan(1000);
    expect(added.hardware).toBeGreaterThan(1000);
    expect(added.bakery).toBeGreaterThan(90);
    expect(added.aliases).toBeGreaterThan(100);
    expect(added.garments).toBeUndefined();
    expect((await catalog.page('garments', 0)).rows.map((r) => r.item)).toEqual(['Team shirt']);
    expect((await catalog.page('kirana', 0)).rows.length).toBeGreaterThan(0);

    // Next start: nothing more to load.
    expect(await catalog.loadStarter(dir)).toEqual({});
    // No starter folder: nothing happens.
    expect(await catalog.loadStarter(path.join(dir, 'missing'))).toEqual({});
  }, 120_000);
});
