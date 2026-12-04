import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeIndianMobile, type VerifyOtpResponse } from '@invoice/shared';
import { buildApp } from '../src/app';
import { openDatabase, type Database } from '../src/db/client';
import { aiCalls, aiInputs, aiLedger, notices, otpRequests, sessions, subscriptions } from '../src/db/schema';
import { loadEnv } from '../src/env';
import type { BillScanner } from '../src/scan/billScanner';
import { AI_DEFAULTS, AiCreditService, costCentiPaise, halvesFor } from '../src/services/aiCredits';
import type { OtpSender } from '../src/sms';

class FakeSender implements OtpSender {
  readonly name = 'fake';
  readonly last = new Map<string, string>();
  async sendOtp(phone: string, code: string) {
    this.last.set(phone, code);
  }
}

/** ₹2.728 at Sonnet prices and ₹88/$ → 3 halves (1½ credits). */
const META = { usage: [{ model: 'claude-sonnet-5-5', input: 9000, output: 1300, cacheRead: 0, cacheWrite: 0 }], requestId: 'req_test' };
let failNext = false;
const scanner: BillScanner = {
  name: 'fake',
  async scan() {
    if (failNext) {
      failNext = false;
      throw new Error('Anthropic is down');
    }
    return { data: { supplierName: 'A', supplierGstin: '', billNo: '1', date: '2026-12-01', hasGst: false, igst: false, lines: [], total: 0 }, meta: META };
  },
};

let app: FastifyInstance;
let database: Database;
let ai: AiCreditService;
const sender = new FakeSender();
let ip = 0;
const env = loadEnv({ NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', OTP_FIXED_CODE: '', SCAN_PER_DAY: '2', ADMIN_PHONES: '+919871899991' });

beforeAll(async () => {
  database = await openDatabase({ pgliteDir: 'memory://' });
  await database.migrate(path.resolve(__dirname, '../drizzle'));
  app = await buildApp({ env, database, otpSender: sender, billScanner: scanner, logger: false });
  ai = new AiCreditService(database.db);
}, 60_000);

afterAll(async () => {
  await app?.close();
  await database?.close();
});

async function login(phone: string, client: 'mobile' | 'web' = 'mobile'): Promise<VerifyOtpResponse> {
  await database.db.delete(otpRequests).where(eq(otpRequests.phone, normalizeIndianMobile(phone)!));
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: `10.18.0.${++ip}` });
  const r = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: sender.last.get(normalizeIndianMobile(phone)!)!, client, deviceName: 'Test phone' } });
  return r.json();
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function store(base: string) {
  const owner = await login(`${base}1`);
  const oH = bearer(owner.accessToken);
  const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: oH, payload: { name: `Store ${base}` } })).json<{ id: string }>();
  await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/invites`, headers: oH, payload: { phone: `${base}2` } });
  const staff = await login(`${base}2`);
  const sH = bearer(staff.accessToken);
  await app.inject({ method: 'POST', url: `/v1/invites/${staff.me.invites[0]!.id}/accept`, headers: sH });
  return { biz, oH, sH, ownerId: owner.me.user.id, staffId: staff.me.user.id };
}

const scan = (bizId: string, h: Record<string, string>, kind = 'sale') => app.inject({ method: 'POST', url: `/v1/businesses/${bizId}/scan-bill`, headers: h, payload: { image: 'aGVsbG8=', mediaType: 'image/jpeg', kind } });

describe('R18 working out the charge', () => {
  it('charges by real cost: ₹2 = 1 credit, rounded up to the next half, at least ½', () => {
    const c = costCentiPaise(META, AI_DEFAULTS);
    expect(c).toBe(27280);
    expect(halvesFor(c, AI_DEFAULTS)).toBe(3);
    expect(halvesFor(1, AI_DEFAULTS)).toBe(1);
    expect(halvesFor(0, AI_DEFAULTS)).toBe(0);
    // Haiku is far cheaper; cache reads cost a tenth.
    expect(costCentiPaise({ usage: [{ model: 'claude-haiku-5-5', input: 9000, output: 1300, cacheRead: 10000, cacheWrite: 0 }], requestId: null }, AI_DEFAULTS)).toBe(1452);
  });
});

describe('R18 AI credits', () => {
  it('records in shadow mode without charging', async () => {
    const { biz, oH } = await store('987181000');
    const r = await scan(biz.id, oH);
    expect(r.statusCode).toBe(200);
    expect(r.json().ai).toMatchObject({ charged: 0 });
    const [call] = await database.db.select().from(aiCalls).where(eq(aiCalls.businessId, biz.id));
    expect(call).toMatchObject({ result: 'free', halves: 3, feature: 'sale_scan', requestId: 'req_test', device: 'Test phone', role: 'owner' });
    const sum = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai`, headers: oH })).json();
    expect(sum).toMatchObject({ enabled: false, status: 'active', balance: { bonus: 5, total: 5 } });
  });

  it('charges, asks consent at the 3rd use, keeps the photo only when agreed, stops at zero, and never charges a failed call', async () => {
    await ai.saveSettings({ enabled: true }, '00000000-0000-0000-0000-000000000000');
    const { biz, oH, ownerId } = await store('987182000');
    // Welcome 5 credits = 10 halves; each scan 3 halves.
    expect((await scan(biz.id, oH)).json().ai).toMatchObject({ charged: 1.5, balance: { total: 3.5 } });
    expect((await scan(biz.id, oH)).json().ai).toMatchObject({ charged: 1.5, balance: { total: 2 } });
    const third = await scan(biz.id, oH);
    expect(third.statusCode).toBe(403);
    expect(third.json()).toMatchObject({ error: 'ai_consent', terms: { version: 1, pricePerCreditPaise: 400 } });
    const stale = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/consent`, headers: oH, payload: { keepInput: true, version: 99 } });
    expect(stale.json().error).toBe('ai_terms_changed');
    const ok = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/consent`, headers: oH, payload: { keepInput: true, version: 1 } });
    expect(ok.json().consent).toMatchObject({ keepInput: true });
    const kept = await scan(biz.id, oH);
    expect(kept.json().ai).toMatchObject({ charged: 1.5, balance: { total: 0.5 } });
    expect(await database.db.select().from(aiInputs)).toHaveLength(1);
    const out = await scan(biz.id, oH);
    expect(out.statusCode).toBe(402);
    expect(out.json()).toMatchObject({ error: 'ai_credits', balance: { total: 0.5 } });

    // Bought credits: the bonus half goes first, then paid.
    await ai.addCredits({ owner: ownerId, credits: 25, kind: 'purchase' });
    failNext = true;
    expect((await scan(biz.id, oH)).statusCode).toBe(502);
    const after = (await scan(biz.id, oH)).json().ai;
    expect(after).toMatchObject({ charged: 1.5, balance: { bonus: 0, paid: 24, total: 24 } });
    const failed = await database.db.select().from(aiCalls).where(and(eq(aiCalls.businessId, biz.id), eq(aiCalls.result, 'failed')));
    expect(failed).toHaveLength(1);
    expect(failed[0]!.halves).toBe(0);
    const hist = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/history`, headers: oH })).json();
    expect(hist.calls.length).toBe(5);
    expect(hist.moves.map((m: { kind: string }) => m.kind)).toEqual(expect.arrayContaining(['purchase', 'welcome']));
  });

  it('lets the owner turn AI off for a staff login', async () => {
    const { biz, oH, sH, staffId } = await store('987183000');
    const put = await app.inject({ method: 'PUT', url: `/v1/businesses/${biz.id}/ai/staff/${staffId}`, headers: oH, payload: { off: true } });
    expect(put.json().staff[0]).toMatchObject({ userId: staffId, off: true });
    const r = await scan(biz.id, sH);
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('ai_staff');
    expect((await app.inject({ method: 'PUT', url: `/v1/businesses/${biz.id}/ai/staff/${staffId}`, headers: sH, payload: { off: false } })).statusCode).toBe(403);
  });

  it('pauses on a burst, tells the owners, and resumes only when an owner confirms', async () => {
    await ai.saveSettings({ enabled: true, spike: { ...AI_DEFAULTS.spike, burstCalls: 2 } }, '00000000-0000-0000-0000-000000000000');
    const { biz, oH, sH, ownerId } = await store('987184000');
    await ai.addCredits({ owner: ownerId, credits: 50, kind: 'add', addType: 'goodwill', reason: 'test' });
    await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/consent`, headers: oH, payload: { keepInput: false, version: 1 } });
    expect((await scan(biz.id, oH)).statusCode).toBe(200);
    expect((await scan(biz.id, oH)).statusCode).toBe(200);
    const paused = await scan(biz.id, oH);
    expect(paused.statusCode).toBe(403);
    expect(paused.json()).toMatchObject({ error: 'ai_paused', paused: { rule: 'burst' } });
    expect((await database.db.select().from(notices).where(and(eq(notices.businessId, biz.id), eq(notices.kind, 'ai')))).length).toBe(1);
    expect((await scan(biz.id, sH)).json().error).toBe('ai_paused');
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/pause-answer`, headers: sH, payload: { itWasUs: true } })).statusCode).toBe(403);
    const resumed = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/pause-answer`, headers: oH, payload: { itWasUs: true } });
    expect(resumed.json()).toMatchObject({ status: 'active' });
    // The burst rule is skipped for the rest of today.
    expect((await scan(biz.id, oH)).statusCode).toBe(200);
    await ai.saveSettings({ spike: AI_DEFAULTS.spike }, '00000000-0000-0000-0000-000000000000');
  });

  it('grants plan credits each month per package, adds an upgrade at once, and expires last month', async () => {
    const { biz, ownerId } = await store('987185000');
    const now = new Date('2026-12-10T06:00:00Z');
    await database.db.insert(subscriptions).values({ businessId: biz.id, planId: 'dukan', periodEnd: new Date('2027-06-01T00:00:00Z') }).onConflictDoUpdate({ target: subscriptions.businessId, set: { planId: 'dukan', periodEnd: new Date('2027-06-01T00:00:00Z') } });
    expect(ai.balanceOf(await ai.wallet(ownerId, now))).toMatchObject({ free: 10, bonus: 5 });
    expect(ai.balanceOf(await ai.wallet(ownerId, now))).toMatchObject({ free: 10 });
    await database.db.update(subscriptions).set({ planId: 'pro' }).where(eq(subscriptions.businessId, biz.id));
    expect(ai.balanceOf(await ai.wallet(ownerId, now))).toMatchObject({ free: 50 });
    const jan = ai.balanceOf(await ai.wallet(ownerId, new Date('2027-01-02T06:00:00Z')));
    expect(jan).toMatchObject({ free: 50, freeMonth: '2027-01', bonus: 5 });
    const kinds = (await database.db.select().from(aiLedger).where(eq(aiLedger.ownerUserId, ownerId))).map((l) => `${l.kind}:${l.halves}`);
    expect(kinds).toEqual(expect.arrayContaining(['grant:20', 'grant:80', 'expire:-100', 'grant:100', 'welcome:10']));
  });

  it('keeps the recharge on the web, and prices it with GST', async () => {
    const { biz, oH } = await store('987186000');
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/recharge-quote?credits=50`, headers: oH })).json().error).toBe('web_only');
    expect(await ai.rechargeQuote(50)).toEqual({ credits: 50, amount: 20000, gst: 3600, total: 23600, pricePerCreditPaise: 400 });
    await expect(ai.rechargeQuote(10)).rejects.toThrow('at least 25');
  });
});

describe('R18 ApnaGalla team roles', () => {
  it('gives each role its own rights and credit limits, waits for approval above them, and logs everything', async () => {
    const { biz } = await store('987187000');
    const owner = bearer((await login('9871899991', 'web')).accessToken);
    const add = (phone: string, roles: string[], partnerCode?: string) =>
      app.inject({ method: 'POST', url: '/v1/admin/team', headers: owner, payload: { phone, name: `Member ${roles[0]}`, roles, partnerCode } });
    expect((await add('9871899992', ['support'])).statusCode).toBe(200);
    expect((await add('9871899993', ['sales'], 'P77')).statusCode).toBe(200);
    expect((await add('9871899991', ['viewer'])).statusCode).toBe(403);

    const supLogin = await login('9871899992', 'web');
    expect(supLogin.me.isAdmin).toBe(true);
    const sup = bearer(supLogin.accessToken);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/me', headers: sup })).json().roles).toEqual(['support']);
    const list = (await app.inject({ method: 'GET', url: '/v1/admin/sellers?q=Store 987187000', headers: sup })).json();
    expect(list.sellers[0]).toMatchObject({ businessId: biz.id, ownerPhone: '+919871870001' });
    const credit = (h: Record<string, string>, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/v1/admin/sellers/${biz.id}/credits`, headers: h, payload });
    expect((await credit(sup, { credits: 20, addType: 'fault_fix', reason: 'Double charge on 3 Dec' })).json()).toEqual({ status: 'added' });
    expect((await credit(sup, { credits: 30, addType: 'fault_fix', reason: 'Big fault on 3 Dec' })).json()).toEqual({ status: 'waiting' });
    expect((await credit(sup, { credits: 10, addType: 'support_testing', reason: 'Tested scans on their phone' })).json()).toEqual({ status: 'added' });
    expect((await credit(sup, { credits: 5, addType: 'support_testing', reason: 'Tested again later' })).json().error).toBe('once_only');
    expect((await credit(sup, { credits: 5, addType: 'promotion', reason: 'Diwali offer' })).json().error).toBe('no_permission');
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/plans', headers: sup, payload: {} })).json().error).toBe('no_permission');
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/ai/settings', headers: sup, payload: { enabled: false } })).json().error).toBe('no_permission');

    // Sales: own sellers only, masked numbers, trial days only.
    const sales = bearer((await login('9871899993', 'web')).accessToken);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/sellers?q=Store 987187000', headers: sales })).json().sellers).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `/v1/admin/sellers/${biz.id}`, headers: sales })).json().error).toBe('not_own_seller');
    await database.db.update(subscriptions).set({ partnerCode: 'P77' }).where(eq(subscriptions.businessId, biz.id));
    const own = (await app.inject({ method: 'GET', url: '/v1/admin/sellers?q=Store 987187000', headers: sales })).json().sellers;
    expect(own[0].ownerPhone).toBe('98•••••001');
    expect((await app.inject({ method: 'POST', url: `/v1/admin/stores/${biz.id}/plan`, headers: sales, payload: { planId: 'pro', months: 12 } })).json().error).toBe('no_permission');
    expect((await app.inject({ method: 'POST', url: `/v1/admin/stores/${biz.id}/plan`, headers: sales, payload: { planId: 'pro', days: 14 } })).statusCode).toBe(200);
    expect((await credit(sales, { credits: 25, addType: 'promotion', reason: 'Signup offer' })).json()).toEqual({ status: 'added' });

    // The Owner approves the waiting request; paid offline makes a GST invoice.
    const reqs = (await app.inject({ method: 'GET', url: '/v1/admin/credit-requests', headers: owner })).json().requests;
    expect(reqs).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: `/v1/admin/credit-requests/${reqs[0].id}`, headers: owner, payload: { approve: true } })).statusCode).toBe(200);
    expect((await credit(owner, { credits: 50, addType: 'paid_offline', reason: 'Paid by UPI', paymentRef: 'UTR123', amountPaise: 23600 })).json()).toEqual({ status: 'added' });
    const detail = (await app.inject({ method: 'GET', url: `/v1/admin/sellers/${biz.id}`, headers: owner })).json();
    // Welcome 5 + 20 + 30 + 10 + 25 = 90 bonus; 50 paid.
    expect(detail.ai.balance).toMatchObject({ bonus: 90, paid: 50 });
    const rows = (await app.inject({ method: 'GET', url: '/v1/admin/credits-added', headers: owner })).json().rows;
    expect(rows.map((r: { addType: string }) => r.addType)).toEqual(expect.arrayContaining(['fault_fix', 'support_testing', 'promotion', 'paid_offline']));

    // Activity: everything for the Owner, own only for Support; a suspend is logged on its own.
    await app.inject({ method: 'POST', url: `/v1/admin/stores/${biz.id}/suspend`, headers: owner, payload: { reason: 'Testing the log' } });
    const all = (await app.inject({ method: 'GET', url: '/v1/admin/activity', headers: owner })).json().rows.map((r: { action: string }) => r.action);
    expect(all).toEqual(expect.arrayContaining(['POST /v1/admin/stores/:businessId/suspend', 'credits.added', 'credits.requested', 'credits.approved', 'POST /v1/admin/team']));
    const mine = (await app.inject({ method: 'GET', url: '/v1/admin/activity', headers: sup })).json().rows;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r: { actorUserId: string }) => r.actorUserId === supLogin.me.user.id)).toBe(true);
  });

  it('ends team sessions after 12 hours and signs out a member who is turned off', async () => {
    const owner = bearer((await login('9871899991', 'web')).accessToken);
    await app.inject({ method: 'POST', url: '/v1/admin/team', headers: owner, payload: { phone: '9871899994', name: 'Ops', roles: ['operations'] } });
    const opsLogin = await login('9871899994', 'web');
    const ops = bearer(opsLogin.accessToken);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/catalog', headers: ops })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/team', headers: ops })).json().error).toBe('no_permission');
    await database.db.update(sessions).set({ createdAt: new Date(Date.now() - 13 * 3_600_000) }).where(eq(sessions.userId, opsLogin.me.user.id));
    expect((await app.inject({ method: 'GET', url: '/v1/admin/catalog', headers: ops })).json().error).toBe('session_expired');
    const again = bearer((await login('9871899994', 'web')).accessToken);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/catalog', headers: again })).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: '/v1/admin/team', headers: owner, payload: { phone: '9871899994', name: 'Ops', roles: ['operations'], active: false } });
    expect((await app.inject({ method: 'GET', url: '/v1/admin/catalog', headers: again })).statusCode).toBe(401);
  });
});

describe('R18 account plan view', () => {
  it('lists the packages, the stores each covers, and a store past the covered number', async () => {
    const { biz, oH, sH } = await store('987188000');
    const until = new Date(Date.now() + 200 * 86_400_000);
    await database.db.insert(subscriptions).values({ businessId: biz.id, planId: 'pro', periodEnd: until }).onConflictDoUpdate({ target: subscriptions.businessId, set: { planId: 'pro', periodEnd: until } });
    const more: string[] = [];
    for (const n of [2, 3, 4]) more.push((await app.inject({ method: 'POST', url: '/v1/businesses', headers: oH, payload: { name: `Branch ${n}` } })).json<{ id: string }>().id);
    const acc = (await app.inject({ method: 'GET', url: `/v1/businesses/${more[2]}/billing/account`, headers: oH })).json();
    expect(acc.packages).toHaveLength(1);
    expect(acc.packages[0]).toMatchObject({ planId: 'pro', covers: 3 });
    expect(acc.stores).toHaveLength(4);
    expect(acc.storesCovered).toBe(3);
    expect(acc.uncovered).toEqual(['Branch 4']);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/billing/account`, headers: sH })).statusCode).toBe(403);
  });
});
