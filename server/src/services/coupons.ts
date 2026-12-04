import { and, eq, gt, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { couponHolds, syncRecords } from '../db/schema';

type Data = Record<string, unknown>;

/** How long a coupon stays held for a bill being made. */
export const HOLD_MINUTES = 10;

export type CouponProblem = 'not_found' | 'not_running' | 'used_up' | 'other_customer' | 'needs_customer';

export interface CouponCheck {
  ok: boolean;
  problem?: CouponProblem;
  /** For a personal coupon: whose it is (shown as "for Anita only"). */
  customerName?: string;
  maxUses: number | null;
  /** Bills (saved or being made right now) using it, other than this one. */
  uses: number;
}

const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

async function offerByCode(db: DB, businessId: string, code: string): Promise<Data | null> {
  const [row] = await db
    .select({ data: syncRecords.data })
    .from(syncRecords)
    .where(and(eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, 'offers'), eq(syncRecords.deleted, false), sql`upper(${syncRecords.data}->>'code') = ${code}`))
    .limit(1);
  return (row?.data as Data | undefined) ?? null;
}

async function customerName(db: DB, businessId: string, id: string): Promise<string> {
  const [row] = await db
    .select({ data: syncRecords.data })
    .from(syncRecords)
    .where(and(eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, 'customers'), eq(syncRecords.id, id)))
    .limit(1);
  return String((row?.data as Data | undefined)?.name ?? '');
}

/**
 * Can this bill use this coupon now? Counts every phone's saved bills with the code (cancelled ones
 * free their use) and the holds of bills still being made elsewhere.
 */
export async function checkCoupon(db: DB, businessId: string, rawCode: string, input: { invoiceId: string; customerId?: string | null; today?: string }, now = new Date()): Promise<CouponCheck> {
  const code = rawCode.trim().toUpperCase();
  const offer = code ? await offerByCode(db, businessId, code) : null;
  if (!offer) return { ok: false, problem: 'not_found', maxUses: null, uses: 0 };
  const today = input.today ?? todayIST();
  const maxUses = typeof offer.customerId === 'string' && offer.customerId ? 1 : typeof offer.maxUses === 'number' && offer.maxUses > 0 ? offer.maxUses : null;
  const owner = typeof offer.customerId === 'string' && offer.customerId ? offer.customerId : null;
  const base = { maxUses, uses: 0 };
  if (owner) {
    const name = await customerName(db, businessId, owner);
    if (!input.customerId) return { ...base, ok: false, problem: 'needs_customer', customerName: name };
    if (input.customerId !== owner) return { ...base, ok: false, problem: 'other_customer', customerName: name };
  }
  const runs = offer.active === true && !offer.deleted && (!offer.from || String(offer.from) <= today) && (!offer.to || String(offer.to) >= today);
  if (!runs) return { ...base, ok: false, problem: 'not_running' };
  if (maxUses == null) return { ...base, ok: true };

  const bills = await db
    .select({ id: syncRecords.id })
    .from(syncRecords)
    .where(
      and(
        eq(syncRecords.businessId, businessId),
        eq(syncRecords.tableName, 'invoices'),
        eq(syncRecords.deleted, false),
        sql`${syncRecords.data}->>'status' = 'saved'`,
        sql`upper(${syncRecords.data}->>'coupon') = ${code}`,
      ),
    );
  const holds = await db
    .select({ id: couponHolds.invoiceId })
    .from(couponHolds)
    .where(and(eq(couponHolds.businessId, businessId), eq(couponHolds.code, code), gt(couponHolds.expiresAt, now)));
  const using = new Set([...bills.map((b) => b.id), ...holds.map((h) => h.id)]);
  using.delete(input.invoiceId);
  const uses = using.size;
  return uses >= maxUses ? { ok: false, problem: 'used_up', maxUses, uses } : { ok: true, maxUses, uses };
}

/** Checks the coupon and, when it can be used, holds it for this bill for 10 minutes. */
export async function holdCoupon(db: DB, businessId: string, userId: string, rawCode: string, input: { invoiceId: string; customerId?: string | null; today?: string }, now = new Date()): Promise<CouponCheck> {
  const code = rawCode.trim().toUpperCase();
  return db.transaction(async (tx) => {
    // One check-and-hold at a time per coupon, so two counters can't both take the last use.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${businessId}:${code}`}))`);
    const r = await checkCoupon(tx as unknown as DB, businessId, code, input, now);
    if (r.ok && r.maxUses != null) {
      const expiresAt = new Date(now.getTime() + HOLD_MINUTES * 60_000);
      await tx
        .insert(couponHolds)
        .values({ businessId, code, invoiceId: input.invoiceId, userId, expiresAt })
        .onConflictDoUpdate({ target: [couponHolds.businessId, couponHolds.code, couponHolds.invoiceId], set: { expiresAt, userId } });
    }
    return r;
  });
}

/** The bill dropped the coupon (or was saved, after which the bill itself counts). */
export async function releaseCoupon(db: DB, businessId: string, rawCode: string, invoiceId: string): Promise<void> {
  await db.delete(couponHolds).where(and(eq(couponHolds.businessId, businessId), eq(couponHolds.code, rawCode.trim().toUpperCase()), eq(couponHolds.invoiceId, invoiceId)));
}
