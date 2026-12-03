import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { syncRecords } from '../db/schema';
import type { SyncService } from './sync';

/**
 * R14 central prices: the owner changes prices in one store and sends them to their other stores.
 * Items are matched by barcode, else by name (case and spaces ignored). Written through the normal
 * sync push, so each store's phones get them on their next sync.
 */
export const centralPricesBody = z.object({
  to: z.array(z.string().uuid()).min(1).max(20),
  items: z
    .array(z.object({ name: z.string().min(1).max(200), barcode: z.string().max(64).optional().nullable(), rate: z.number().int().min(0), mrp: z.number().int().min(0).optional().nullable() }))
    .min(1)
    .max(2000),
});
export type CentralPricesBody = z.infer<typeof centralPricesBody>;

const key = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export async function sendPrices(db: DB, sync: SyncService, userId: string, businessId: string, items: CentralPricesBody['items']): Promise<{ updated: number; notFound: number }> {
  const rows = await db
    .select({ id: syncRecords.id, data: syncRecords.data })
    .from(syncRecords)
    .where(and(eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, 'items'), eq(syncRecords.deleted, false)));
  const byBarcode = new Map<string, (typeof rows)[number]>();
  const byName = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.data.deleted) continue;
    if (typeof r.data.barcode === 'string' && r.data.barcode) byBarcode.set(r.data.barcode, r);
    if (typeof r.data.name === 'string') byName.set(key(r.data.name), r);
  }
  const now = new Date().toISOString();
  const changes: { table: 'items'; id: string; data: Record<string, unknown> }[] = [];
  let notFound = 0;
  for (const it of items) {
    const hit = (it.barcode && byBarcode.get(it.barcode)) || byName.get(key(it.name));
    if (!hit) {
      notFound++;
      continue;
    }
    if (hit.data.rate === it.rate && (it.mrp == null || hit.data.mrp === it.mrp)) continue;
    changes.push({ table: 'items', id: hit.id, data: { ...hit.data, rate: it.rate, ...(it.mrp != null ? { mrp: it.mrp } : {}), updatedAt: now, updatedBy: userId } });
  }
  for (let i = 0; i < changes.length; i += 100) await sync.push({ businessId, userId, role: 'owner', client: 'web' }, changes.slice(i, i + 100) as never);
  return { updated: changes.length, notFound };
}
