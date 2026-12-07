import { todayISO } from '@invoice/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Item } from './db';

const QUICK_MAX = 12;
const WINDOW_DAYS = 30;

/** How many saved bills each item was on in the last 30 days (by item id). */
export async function topSellerCounts(businessId: string, today = todayISO()): Promise<Map<string, number>> {
  const d = new Date(`${today}T00:00:00`);
  d.setDate(d.getDate() - WINDOW_DAYS);
  const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const bills = await db.invoices
    .where('[businessId+date]')
    .between([businessId, from], [businessId, today], true, true)
    .filter((b) => b.status === 'saved')
    .toArray();
  const counts = new Map<string, number>();
  for (const b of bills) {
    const seen = new Set<string>();
    for (const l of b.lines) if (l.itemId && !seen.has(l.itemId)) seen.add(l.itemId), counts.set(l.itemId, (counts.get(l.itemId) ?? 0) + 1);
  }
  return counts;
}

/** The tap grid on New sale: pinned favourites first, then the month's top sellers, then A–Z. */
export function orderQuick(items: Item[], counts: Map<string, number>, max = QUICK_MAX): Item[] {
  const rank = (i: Item) => (i.pinned ? 1_000_000 : 0) + (counts.get(i.id) ?? 0);
  return [...items].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name)).slice(0, max);
}

export function useQuickItems(businessId: string, items: Item[] | undefined): Item[] {
  const counts = useLiveQuery(() => topSellerCounts(businessId), [businessId]);
  return items ? orderQuick(items, counts ?? new Map()) : [];
}

/** Bills per item in the last 30 days (for the counter keys' order). */
export function useTopCounts(businessId: string): Map<string, number> | undefined {
  return useLiveQuery(() => topSellerCounts(businessId), [businessId]);
}
