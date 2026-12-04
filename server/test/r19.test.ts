import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeIndianMobile, type VerifyOtpResponse } from '@invoice/shared';
import { buildApp } from '../src/app';
import { openDatabase, type Database } from '../src/db/client';
import { couponHolds, otpRequests, syncRecords } from '../src/db/schema';
import { loadEnv } from '../src/env';
import { checkCoupon } from '../src/services/coupons';
import type { OtpSender } from '../src/sms';

class FakeSender implements OtpSender {
  readonly name = 'fake';
  readonly last = new Map<string, string>();
  async sendOtp(phone: string, code: string) {
    this.last.set(phone, code);
  }
}

let app: FastifyInstance;
let database: Database;
const sender = new FakeSender();
let ip = 0;
let seq = 1;
const env = loadEnv({ NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', OTP_FIXED_CODE: '' });

beforeAll(async () => {
  database = await openDatabase({ pgliteDir: 'memory://' });
  await database.migrate(path.resolve(__dirname, '../drizzle'));
  app = await buildApp({ env, database, otpSender: sender, logger: false });
}, 60_000);

afterAll(async () => {
  await app?.close();
  await database?.close();
});

async function login(phone: string): Promise<VerifyOtpResponse> {
  await database.db.delete(otpRequests).where(eq(otpRequests.phone, normalizeIndianMobile(phone)!));
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: `10.19.0.${++ip}` });
  const r = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: sender.last.get(normalizeIndianMobile(phone)!)!, client: 'mobile', deviceName: 'Test phone' } });
  return r.json();
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function put(businessId: string, tableName: string, id: string, data: Record<string, unknown>) {
  const row = { businessId, tableName, id, data: { id, businessId, ...data }, updatedAt: new Date(), seq: seq++, deleted: false };
  await database.db.insert(syncRecords).values(row).onConflictDoUpdate({ target: [syncRecords.businessId, syncRecords.tableName, syncRecords.id], set: { data: row.data, seq: row.seq } });
}

describe('R19 shop coupons: online check and hold', () => {
  let biz: string;
  let h: Record<string, string>;
  let other: Record<string, string>;
  const hold = (body: Record<string, unknown>, headers = h) => app.inject({ method: 'POST', url: `/v1/businesses/${biz}/coupons/hold`, headers, payload: { today: '2026-12-04', ...body } });

  beforeAll(async () => {
    const owner = await login('9871900011');
    h = bearer(owner.accessToken);
    biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name: 'Coupon Store' } })).json<{ id: string }>().id;
    other = bearer((await login('9871900099')).accessToken);
    await put(biz, 'customers', 'c-anita', { name: 'Anita Sharma', phone: '+919871900012' });
    await put(biz, 'offers', 'o-gen', { name: 'Diwali', code: 'DIWALI50', kind: 'amount', amount: 5000, active: true, maxUses: 2 });
    await put(biz, 'offers', 'o-any', { name: 'Always', code: 'WELCOME', kind: 'percent', pct: 5, active: true });
    await put(biz, 'offers', 'o-me', { name: 'For Anita', code: 'ANITA-7KQ2', kind: 'amount', amount: 10000, active: true, customerId: 'c-anita', from: '2026-12-01', to: '2026-12-31' });
    await put(biz, 'offers', 'o-old', { name: 'Old', code: 'OLD', kind: 'amount', amount: 100, active: true, to: '2026-11-30' });
  });

  it('a personal coupon works only on its customer’s bill, once', async () => {
    expect((await hold({ code: 'anita-7kq2', invoiceId: 'inv-1' })).json()).toMatchObject({ ok: false, problem: 'needs_customer', customerName: 'Anita Sharma' });
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-1', customerId: 'c-other' })).json()).toMatchObject({ ok: false, problem: 'other_customer' });
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-1', customerId: 'c-anita' })).json()).toMatchObject({ ok: true, maxUses: 1, uses: 0 });
    // Held for inv-1: another counter can't take it, the same bill can check again.
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-2', customerId: 'c-anita' })).json()).toMatchObject({ ok: false, problem: 'used_up' });
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-1', customerId: 'c-anita' })).json()).toMatchObject({ ok: true });
  });

  it('release frees the hold; a saved bill uses it; a cancelled bill frees it', async () => {
    await app.inject({ method: 'POST', url: `/v1/businesses/${biz}/coupons/release`, headers: h, payload: { code: 'ANITA-7KQ2', invoiceId: 'inv-1' } });
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-2', customerId: 'c-anita' })).json()).toMatchObject({ ok: true });
    await put(biz, 'invoices', 'inv-2', { status: 'saved', coupon: 'ANITA-7KQ2', billTo: { customerId: 'c-anita', name: 'Anita Sharma' } });
    await database.db.delete(couponHolds);
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-3', customerId: 'c-anita' })).json()).toMatchObject({ ok: false, problem: 'used_up', uses: 1 });
    await put(biz, 'invoices', 'inv-2', { status: 'cancelled', coupon: 'ANITA-7KQ2' });
    expect((await hold({ code: 'ANITA-7KQ2', invoiceId: 'inv-3', customerId: 'c-anita' })).json()).toMatchObject({ ok: true });
  });

  it('a generic coupon counts saved bills and live holds up to its limit; holds expire', async () => {
    await put(biz, 'invoices', 'g-1', { status: 'saved', coupon: 'diwali50' });
    expect((await hold({ code: 'DIWALI50', invoiceId: 'g-2' })).json()).toMatchObject({ ok: true, uses: 1, maxUses: 2 });
    expect((await hold({ code: 'DIWALI50', invoiceId: 'g-3' })).json()).toMatchObject({ ok: false, problem: 'used_up', uses: 2 });
    // Ten minutes later the hold of g-2 has lapsed.
    const later = await checkCoupon(database.db, biz, 'DIWALI50', { invoiceId: 'g-3', today: '2026-12-04' }, new Date(Date.now() + 11 * 60_000));
    expect(later).toMatchObject({ ok: true, uses: 1 });
    // No limit: never held, always fine.
    expect((await hold({ code: 'WELCOME', invoiceId: 'g-9' })).json()).toMatchObject({ ok: true, maxUses: null });
  });

  it('unknown, ended and other stores’ coupons are refused', async () => {
    expect((await hold({ code: 'NOPE', invoiceId: 'x' })).json()).toMatchObject({ ok: false, problem: 'not_found' });
    expect((await hold({ code: 'OLD', invoiceId: 'x' })).json()).toMatchObject({ ok: false, problem: 'not_running' });
    expect((await hold({ code: 'WELCOME', invoiceId: 'x' }, other)).statusCode).toBe(403);
    expect((await hold({ code: '', invoiceId: 'x' })).statusCode).toBe(400);
  });
});
