import { createHmac } from 'node:crypto';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeIndianMobile, type VerifyOtpResponse } from '@invoice/shared';
import { buildApp } from '../src/app';
import { BillingService, SEED, referralCodeOf } from '../src/billing/billing';
import { openDatabase, type Database } from '../src/db/client';
import { otpRequests, platformPayments } from '../src/db/schema';
import { loadEnv } from '../src/env';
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
const env = loadEnv({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-test-secret-test-secret-123',
  OTP_FIXED_CODE: '',
  RAZORPAY_WEBHOOK_SECRET: 'whsec',
  PLANS_ENFORCED: 'true',
  PLANS_LAUNCH: '2026-01-01',
  ADMIN_PHONES: '9870410001',
});

beforeAll(async () => {
  database = await openDatabase({ pgliteDir: 'memory://' });
  await database.migrate(path.resolve(__dirname, '../drizzle'));
  app = await buildApp({ env, database, otpSender: sender, billScanner: null, logger: false });
}, 60_000);

afterAll(async () => {
  await app?.close();
  await database?.close();
});

async function login(phone: string, client: 'mobile' | 'web' = 'mobile'): Promise<VerifyOtpResponse> {
  await database.db.delete(otpRequests).where(eq(otpRequests.phone, normalizeIndianMobile(phone)!));
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: `10.8.0.${++ip}` });
  return (await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: sender.last.get(normalizeIndianMobile(phone)!)!, client } })).json();
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

describe('plans and billing', () => {
  const admin = async () => bearer((await login('9870410001', 'web')).accessToken);
  const newStore = async (h: Record<string, string>, name: string) => (await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name } })).json<{ id: string }>();
  const statusOf = async (id: string, h: Record<string, string>) => (await app.inject({ method: 'GET', url: `/v1/businesses/${id}/billing`, headers: h })).json();
  const date = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const bill = (id: string, extra: Record<string, unknown> = {}) => ({
    table: 'invoices',
    id,
    data: { id, status: 'saved', number: `INV/${id}`, date: date(), lines: [{ id: 'l', name: 'x', qty: 1, rate: 100 }], totals: { grandTotal: 100 }, updatedAt: new Date().toISOString(), ...extra },
  });

  it('a new store is on a 14-day trial; Dukan and Dukan Pro sell for 6, 12 or 36 months plus GST; a signed payment extends the plan once', async () => {
    const owner = await login('9870410101');
    const oH = bearer(owner.accessToken);
    const biz = await newStore(oH, 'Plan Shop');
    const b = await statusOf(biz.id, oH);
    expect(b.status).toMatchObject({ state: 'trial', planId: 'pro', daysLeft: 14, enforced: true, canPay: false, billsUsed: 0, limits: { billsTotal: 100, items: 50, customers: 25, watermark: true } });
    expect(b.status.features).toContain('web');
    expect(b.status.after).toMatchObject({ planId: 'free', limits: { billsPerMonth: 30 } });
    expect(b.plans.map((p: { id: string }) => p.id)).toEqual(['free', 'dukan', 'pro']);

    const quote = (planId: string, period: string, code?: string) => app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/billing/quote`, headers: oH, payload: { planId, period, code } });
    expect((await quote('dukan', '12')).json()).toMatchObject({ amount: 200000, gst: 36000, total: 236000 });
    expect((await quote('pro', '36')).json()).toMatchObject({ amount: 650000, total: 767000 });
    expect((await quote('dukan', 'month')).statusCode).toBe(400); // not sold monthly
    expect((await quote('dukan', '12', 'NOPE')).statusCode).toBe(400);
    expect((await quote('dukan', '12', referralCodeOf(biz.id))).statusCode).toBe(400); // not your own code

    const aH = await admin();
    expect((await app.inject({ method: 'POST', url: '/v1/admin/coupons', headers: aH, payload: { code: 'DIST50', kind: 'pct', value: 50, partner: 'Ramesh Distributors' } })).statusCode).toBe(200);
    expect((await quote('dukan', '6', 'dist50')).json()).toMatchObject({ amount: 55000, code: 'DIST50' });
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/billing/pay`, headers: oH, payload: { planId: 'dukan', period: '12' } })).statusCode).toBe(400);

    // A payment link (made as if by Razorpay) gets paid: the webhook must be signed.
    await database.db.insert(platformPayments).values({ businessId: biz.id, planId: 'dukan', period: '12', amount: 100000, gst: 18000, total: 118000, code: 'DIST50', linkId: 'plink_1' });
    const body = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_1' } } } });
    const hook = (sig: string) => app.inject({ method: 'POST', url: '/v1/billing/razorpay-webhook', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig }, payload: body });
    expect((await hook('bad')).statusCode).toBe(400);
    const sig = createHmac('sha256', 'whsec').update(body).digest('hex');
    expect((await hook(sig)).json()).toEqual({ result: 'ok' });
    expect((await hook(sig)).json()).toEqual({ result: 'ok' });
    const after = (await statusOf(biz.id, oH)).status;
    expect(after).toMatchObject({ state: 'active', planId: 'dukan', planName: 'Dukan', features: ['orders', 'jobs', 'onlineStore'] });
    expect(after.daysLeft).toBeGreaterThan(360);
    const inv = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/billing/invoices`, headers: oH })).json().invoices;
    expect(inv).toHaveLength(1);
    expect(inv[0].invoiceNo).toMatch(/^AG\/\d{2}-\d{2}\/00001$/);
    const coupons = (await app.inject({ method: 'GET', url: '/v1/admin/coupons', headers: aH })).json().coupons;
    expect(coupons[0]).toMatchObject({ code: 'DIST50', used: 1 });

    // Moving up to Dukan Pro: the unused Dukan days come off; moving down waits for the end.
    const up = (await quote('pro', '12')).json();
    expect(up.credit).toBeGreaterThan(190000);
    expect(up.amount).toBe(250000 - up.credit);
    await app.inject({ method: 'POST', url: `/v1/admin/stores/${biz.id}/plan`, headers: aH, payload: { planId: 'pro', months: 12 } });
    expect((await quote('dukan', '12')).statusCode).toBe(400);
  });

  it('the trial ends at 100 bills; sample bills never count; bills over the limit are never refused', async () => {
    const owner = await login('9870410111');
    const oH = bearer(owner.accessToken);
    const biz = await newStore(oH, 'Trial Shop');
    const aH = await admin();
    await app.inject({ method: 'PUT', url: '/v1/admin/plans', headers: aH, payload: { id: 'free', name: 'Free', priceMonthly: 0, priceYearly: 0, prices: {}, limits: { stores: 1, staff: 0, billsPerMonth: 1, items: 50, customers: 25, features: [], watermark: true }, active: true, sort: 0 } });
    const service = new BillingService(database.db, { ...env });
    for (const changes of [[bill('s1', { sample: true }), ...Array.from({ length: 50 }, (_, i) => bill(`t${i}`))], Array.from({ length: 50 }, (_, i) => bill(`u${i}`))]) {
      const pushed = (await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/sync/push`, headers: oH, payload: { changes } })).json().results;
      expect(pushed.every((r: { status: string }) => r.status === 'ok')).toBe(true);
    }
    const st = await service.status(biz.id);
    expect(st).toMatchObject({ state: 'free', planId: 'free', billsUsed: 100 });
    // On Free (1 bill a month here) a phone's bills still sync: it may have made them offline.
    const more = (await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/sync/push`, headers: oH, payload: { changes: [bill('x1'), bill('x2')] } })).json().results;
    expect(more.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok']);
    await app.inject({ method: 'PUT', url: '/v1/admin/plans', headers: aH, payload: { ...SEED[0], sort: 0 } });
  });

  it('staff, web billing and stores follow the plan; a lapsed plan has grace, then Free', async () => {
    const owner = await login('9870410201');
    const oH = bearer(owner.accessToken);
    const aH = await admin();
    const first = await newStore(oH, 'First Shop');
    const second = await newStore(oH, 'Second Shop');
    // An owner's second store gets no trial of its own: it is on Free.
    expect((await statusOf(second.id, oH)).status).toMatchObject({ state: 'free', limits: { staff: 0 } });
    const invite = (id: string, phone: string) => app.inject({ method: 'POST', url: `/v1/businesses/${id}/invites`, headers: oH, payload: { phone } });
    const refused = await invite(second.id, '9870410202');
    expect(refused.json()).toMatchObject({ error: 'plan_limit' });

    // Dukan: one staff login; no billing on a computer.
    await app.inject({ method: 'POST', url: `/v1/admin/stores/${second.id}/plan`, headers: aH, payload: { planId: 'dukan', months: 6 } });
    expect((await invite(second.id, '9870410202')).statusCode).toBeLessThan(300);
    const staff = await login('9870410202');
    const sH = bearer(staff.accessToken);
    await app.inject({ method: 'POST', url: `/v1/invites/${staff.me.invites[0]!.id}/accept`, headers: sH });
    expect((await invite(second.id, '9870410203')).statusCode).toBe(400);
    const web = bearer((await login('9870410201', 'web')).accessToken);
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${second.id}/sync/push`, headers: web, payload: { changes: [bill('w1')] } })).statusCode).toBe(402);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${second.id}/sync/pull?since=0`, headers: sH })).statusCode).toBe(200);

    // The plan is taken away: the staff login is paused (its data stays on the server).
    await app.inject({ method: 'POST', url: `/v1/admin/stores/${second.id}/plan`, headers: aH, payload: { planId: 'free', days: 0 } });
    const paused = await app.inject({ method: 'GET', url: `/v1/businesses/${second.id}/sync/pull?since=0`, headers: sH });
    expect(paused.statusCode).toBe(402);
    expect(paused.json().error).toBe('plan_staff');
    expect((await statusOf(second.id, sH)).status.staffPaused).toBe(true);

    // Dukan Pro on the first store covers the second (it allows 3 stores).
    await app.inject({ method: 'POST', url: `/v1/admin/stores/${first.id}/plan`, headers: aH, payload: { planId: 'pro', months: 12 } });
    expect((await statusOf(second.id, oH)).status).toMatchObject({ state: 'active', planId: 'pro', coveredBy: 'First Shop' });
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${second.id}/sync/pull?since=0`, headers: sH })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${second.id}/sync/push`, headers: web, payload: { changes: [bill('w2')] } })).statusCode).toBe(200);

    // A paid plan that ended: grace days, then Free.
    const service = new BillingService(database.db, env);
    const day = 86_400_000;
    expect((await service.status(first.id, new Date(Date.now() + 368 * day))).state).toBe('grace');
    expect(await service.status(first.id, new Date(Date.now() + 380 * day))).toMatchObject({ state: 'free', limits: { billsPerMonth: 30 } });
  });

  it('stores made before the launch get a free period from the launch day; limits wait for the launch', async () => {
    const owner = await login('9870410301');
    const biz = await newStore(bearer(owner.accessToken), 'Old Shop');
    const tomorrow = new Date(Date.now() + 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
    const later = new BillingService(database.db, { ...env, PLANS_LAUNCH: tomorrow });
    const st = await later.status(biz.id);
    expect(st).toMatchObject({ state: 'trial', enforced: false, limits: { watermark: false } });
    expect(st.limits.billsTotal).toBeUndefined();
    expect(st.daysLeft).toBeGreaterThanOrEqual(31);
    expect(new BillingService(database.db, { ...env, PLANS_LAUNCH: undefined }).enforced()).toBe(false);

    // The admin can end a trial: Free from now.
    const aH = await admin();
    expect((await app.inject({ method: 'POST', url: `/v1/admin/stores/${biz.id}/plan`, headers: aH, payload: { planId: 'free', days: 0 } })).json().status).toMatchObject({ state: 'free', planId: 'free' });
  });
});

describe('shared product list', () => {
  it('admins upload; phones download changes only; replaced rows are removed', async () => {
    const admin = bearer((await login('9870410001', 'web')).accessToken);
    const shop = bearer((await login('9870410301')).accessToken);
    const row = (item: string, brand: string | null, size: number | null, extra: Record<string, unknown> = {}) => ({ category: 'Atta & Flour', item, brand, size, sizeUnit: size ? 'kg' : null, sellUnit: 'pcs', hsn: '1101', gstPct: 5, otherNames: ['आटा'], ...extra });
    const up = (rows: unknown[], replace = false) => app.inject({ method: 'POST', url: '/v1/admin/catalog/import', headers: admin, payload: { section: 'kirana', rows, replace } });

    expect((await app.inject({ method: 'POST', url: '/v1/admin/catalog/import', headers: shop, payload: { section: 'kirana', rows: [] } })).statusCode).toBe(403);
    expect((await up([row('Wheat Atta', 'Aashirvaad', 5), row('Wheat Atta', 'Aashirvaad', 10), row('Wheat Atta', null, null)])).json()).toEqual({ added: 3, updated: 0, unchanged: 0, removed: 0 });
    expect((await up([{ ...row('Bad', null, null), hsn: '12' }])).statusCode).toBe(400);

    const pull = async (since: number) => (await app.inject({ method: 'GET', url: `/v1/catalog/items/kirana?since=${since}`, headers: shop })).json<{ rows: { item: string; brand: string | null; deleted?: boolean }[]; cursor: number; more: boolean }>();
    const first = await pull(0);
    expect(first.rows).toHaveLength(3);
    expect(first.more).toBe(false);

    // Same sheet again: nothing changes, so nothing new to download.
    expect((await up([row('Wheat Atta', 'Aashirvaad', 5), row('Wheat Atta', 'Aashirvaad', 10), row('Wheat Atta', null, null)])).json()).toMatchObject({ unchanged: 3 });
    expect((await pull(first.cursor)).rows).toHaveLength(0);

    // A GST fix and a replace that drops the 10 kg pack.
    expect((await up([row('Wheat Atta', 'Aashirvaad', 5, { gstPct: 0 }), row('Wheat Atta', null, null)], true)).json()).toEqual({ added: 0, updated: 1, unchanged: 1, removed: 1 });
    const next = await pull(first.cursor);
    expect(next.rows.map((r) => r.deleted ?? false).sort()).toEqual([false, true]);
    expect((await app.inject({ method: 'GET', url: '/v1/catalog/items/nope', headers: shop })).statusCode).toBe(400);

    await app.inject({ method: 'POST', url: '/v1/admin/catalog-aliases/import', headers: admin, payload: { rows: [{ word: 'Ashirwad', means: 'Aashirvaad' }] } });
    const al = (await app.inject({ method: 'GET', url: '/v1/catalog/aliases?since=0', headers: shop })).json<{ rows: { word: string }[] }>();
    expect(al.rows.map((r) => r.word)).toEqual(['ashirwad']);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/catalog', headers: admin })).json().sections).toEqual([expect.objectContaining({ section: 'kirana', items: 2 })]);
  });
});

describe('compression', () => {
  it('big replies are gzipped when asked, small ones are not', async () => {
    const shop = bearer((await login('9870410302')).accessToken);
    const admin = bearer((await login('9870410001', 'web')).accessToken);
    const rows = Array.from({ length: 40 }, (_, i) => ({ category: 'Rice', item: `Basmati Rice ${i}`, brand: 'India Gate', size: 1, sizeUnit: 'kg', sellUnit: 'pcs', hsn: '1006', gstPct: 5, otherNames: ['चावल'] }));
    await app.inject({ method: 'POST', url: '/v1/admin/catalog/import', headers: admin, payload: { section: 'garments', rows } });
    const big = await app.inject({ method: 'GET', url: '/v1/catalog/items/garments?since=0', headers: { ...shop, 'accept-encoding': 'gzip' } });
    expect(big.statusCode).toBe(200);
    expect(big.headers['content-encoding']).toBe('gzip');
    const plain = await app.inject({ method: 'GET', url: '/v1/catalog/items/garments?since=0', headers: shop });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.json().rows.length).toBeGreaterThan(0);
    const small = await app.inject({ method: 'GET', url: '/health', headers: { 'accept-encoding': 'gzip' } });
    expect(small.headers['content-encoding']).toBeUndefined();
  });
});

describe('web app', () => {
  it('the server hands out the built web app; /admin and other pages get index.html, the API stays JSON', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>ApnaGalla</title>');
    fs.writeFileSync(path.join(dir, 'assets', 'app-abc.js'), 'console.log(1)');
    const web = await buildApp({ env: { ...env, WEB_DIR: dir }, database, otpSender: sender, billScanner: null, logger: false });
    try {
      const page = await web.inject({ method: 'GET', url: '/admin', headers: { accept: 'text/html' } });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('ApnaGalla');
      expect((await web.inject({ method: 'GET', url: '/' })).body).toContain('ApnaGalla');
      const js = await web.inject({ method: 'GET', url: '/assets/app-abc.js' });
      expect(js.headers['cache-control']).toContain('immutable');
      const api = await web.inject({ method: 'GET', url: '/v1/nope', headers: { accept: 'text/html' } });
      expect(api.statusCode).toBe(404);
      expect(api.json().error).toBe('not_found');
    } finally {
      await web.close();
    }
  });
});
