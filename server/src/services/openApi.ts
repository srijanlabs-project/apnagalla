import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { and, desc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client';
import { apiKeys, syncRecords, webhooks } from '../db/schema';

/**
 * R15 X5: the store's own API keys (read bills, items and customers from its accounting or
 * website) and webhooks (its URL is told when a bill or payment is saved). Owner only.
 * Keys are shown once; only a SHA-256 hash is kept.
 */
export const WEBHOOK_EVENTS = ['invoice.saved', 'payment.saved', 'customer.saved', 'item.saved'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const hash = (key: string) => createHash('sha256').update(key).digest('hex');

export const apiKeyBody = z.object({ name: z.string().trim().min(1).max(60) });
export const webhookBody = z.object({
  url: z
    .string()
    .trim()
    .url()
    .max(500)
    .refine((u) => okUrl(u), 'Use an https:// address on the internet'),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
});

/** Webhooks go only to public https addresses: no IPs, localhost or internal names. */
export function okUrl(u: string): boolean {
  try {
    const url = new URL(u);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !isIP(host.replace(/^\[|\]$/g, '')) && host.includes('.') && !host.endsWith('.local') && !host.endsWith('.internal') && !host.endsWith('localhost') && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Which event a synced table's change is. */
const EVENT_OF: Record<string, WebhookEvent> = { invoices: 'invoice.saved', payments: 'payment.saved', customers: 'customer.saved', items: 'item.saved' };

export class OpenApiService {
  constructor(private readonly db: DB) {}

  async createKey(businessId: string, name: string): Promise<{ id: string; key: string; prefix: string }> {
    const key = `ag_${randomBytes(24).toString('base64url')}`;
    const prefix = key.slice(0, 10);
    const [row] = await this.db.insert(apiKeys).values({ businessId, name, prefix, keyHash: hash(key) }).returning({ id: apiKeys.id });
    return { id: row!.id, key, prefix };
  }

  listKeys(businessId: string) {
    return this.db
      .select({ id: apiKeys.id, name: apiKeys.name, prefix: apiKeys.prefix, createdAt: apiKeys.createdAt, lastUsedAt: apiKeys.lastUsedAt })
      .from(apiKeys)
      .where(and(eq(apiKeys.businessId, businessId), isNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.createdAt));
  }

  async revokeKey(businessId: string, id: string): Promise<void> {
    await this.db.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.businessId, businessId), eq(apiKeys.id, id)));
  }

  /** The store a key belongs to, or null. */
  async storeOfKey(key: string): Promise<string | null> {
    if (!key.startsWith('ag_') || key.length > 80) return null;
    const [row] = await this.db
      .select({ id: apiKeys.id, businessId: apiKeys.businessId })
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, hash(key)), isNull(apiKeys.revokedAt)))
      .limit(1);
    if (!row) return null;
    await this.db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id));
    return row.businessId;
  }

  /** Records of one table (not deleted), newest first; bills and payments by date. */
  async records(businessId: string, table: 'invoices' | 'payments' | 'items' | 'customers', q: { from?: string; to?: string; limit: number; offset: number }) {
    const conds = [eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, table), eq(syncRecords.deleted, false)];
    if (q.from) conds.push(gte(sql`${syncRecords.data}->>'date'`, q.from));
    if (q.to) conds.push(lte(sql`${syncRecords.data}->>'date'`, q.to));
    const rows = await this.db
      .select({ data: syncRecords.data })
      .from(syncRecords)
      .where(and(...conds))
      .orderBy(desc(syncRecords.updatedAt))
      .limit(q.limit)
      .offset(q.offset);
    // Drafts and held bills are not bills yet; purchase prices stay private.
    return rows
      .map((r) => r.data)
      .filter((d) => table !== 'invoices' || d.status === 'saved' || d.status === 'cancelled')
      .map((d) => (table === 'items' ? { ...d, purchasePrice: undefined } : d));
  }

  async createWebhook(businessId: string, url: string, events: WebhookEvent[]): Promise<{ id: string; secret: string }> {
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const [row] = await this.db.insert(webhooks).values({ businessId, url, secret, events }).returning({ id: webhooks.id });
    return { id: row!.id, secret };
  }

  listWebhooks(businessId: string) {
    return this.db
      .select({ id: webhooks.id, url: webhooks.url, events: webhooks.events, lastStatus: webhooks.lastStatus, lastError: webhooks.lastError, lastAt: webhooks.lastAt, disabledAt: webhooks.disabledAt })
      .from(webhooks)
      .where(eq(webhooks.businessId, businessId))
      .orderBy(desc(webhooks.createdAt));
  }

  async deleteWebhook(businessId: string, id: string): Promise<void> {
    await this.db.delete(webhooks).where(and(eq(webhooks.businessId, businessId), eq(webhooks.id, id)));
  }

  /**
   * After a sync push: tell the store's webhooks about saved bills, payments, customers and items.
   * Runs in the background; a failure is recorded on the webhook, never seen by the phone.
   */
  async notify(businessId: string, changes: { table: string; id: string; data?: Record<string, unknown> }[], fetchFn: typeof fetch = fetch): Promise<void> {
    const hooks = (await this.db.select().from(webhooks).where(and(eq(webhooks.businessId, businessId), isNull(webhooks.disabledAt)))).filter((h) => h.events.length);
    if (!hooks.length) return;
    for (const ch of changes) {
      const event = EVENT_OF[ch.table];
      if (!event || !ch.data) continue;
      if (ch.table === 'invoices' && ch.data.status !== 'saved' && ch.data.status !== 'cancelled') continue;
      const data = ch.table === 'items' ? { ...ch.data, purchasePrice: undefined } : ch.data;
      for (const h of hooks.filter((x) => x.events.includes(event))) {
        const body = JSON.stringify({ event, businessId, id: ch.id, at: new Date().toISOString(), data });
        const ts = Math.floor(Date.now() / 1000);
        const sig = createHmac('sha256', h.secret).update(`${ts}.${body}`).digest('hex');
        let status: number | null = null;
        let error: string | null = null;
        try {
          const res = await fetchFn(h.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-apnagalla-event': event, 'x-apnagalla-signature': `t=${ts},v1=${sig}` },
            body,
            redirect: 'manual',
            signal: AbortSignal.timeout(5000),
          });
          status = res.status;
          if (res.status >= 300) error = `HTTP ${res.status}`;
        } catch (e) {
          error = (e as Error).message.slice(0, 200);
        }
        await this.db.update(webhooks).set({ lastStatus: status, lastError: error, lastAt: new Date() }).where(eq(webhooks.id, h.id));
      }
    }
  }
}
