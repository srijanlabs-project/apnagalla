import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeIndianMobile, type VerifyOtpResponse } from '@invoice/shared';
import { buildApp } from '../src/app';
import { openDatabase, type Database } from '../src/db/client';
import { aiCalls, aiInputs, aiLedger, otpRequests, subscriptions } from '../src/db/schema';
import { loadEnv } from '../src/env';
import { metaOf, ScanError, type AiMeta, type BillScanner } from '../src/scan/billScanner';
import { AI_DEFAULTS, AiCreditService, costCentiPaise } from '../src/services/aiCredits';
import type { OtpSender } from '../src/sms';

/**
 * R18 regression: every AI feature (bill scan, sale scan, product photo, message order, voice) through
 * the credit gate, the ways a call can fail, the pool order, admin and owner controls, and clean-up.
 */
class FakeSender implements OtpSender {
  readonly name = 'fake';
  readonly last = new Map<string, string>();
  async sendOtp(phone: string, code: string) {
    this.last.set(phone, code);
  }
}

/** 3 halves (1½ credits) per call. */
const META: AiMeta = { usage: [{ model: 'claude-sonnet-5-5', input: 9000, output: 1300, cacheRead: 0, cacheWrite: 0 }], requestId: 'req_reg' };
let mode: 'ok' | 'refuse' | 'unreadable' | 'down' = 'ok';
function answer<T>(data: T) {
  const m = mode;
  mode = 'ok';
  if (m === 'refuse') throw new ScanError('Refused', META, true);
  if (m === 'unreadable') throw new ScanError('No items found', META, false);
  if (m === 'down') throw new Error('Anthropic is down');
  return { data, meta: META };
}
const scanner: BillScanner = {
  name: 'fake',
  async scan() {
    return answer({ supplierName: 'A', supplierGstin: '', billNo: '1', date: '2026-12-01', hasGst: false, igst: false, lines: [], total: 0 });
  },
  async readProduct() {
    return answer({ name: 'Tea', brand: 'X', mrp: 100, barcode: '', hsn: '', taxPct: 5, unit: 'pcs', size: '250 g' });
  },
  async readOrder() {
    return answer({ customerName: '', lines: [{ name: 'Rice', qty: 2, unit: 'kg' }] });
  },
};

let app: FastifyInstance;
let database: Database;
let ai: AiCreditService;
const sender = new FakeSender();
let ip = 0;
const SYS = '00000000-0000-0000-0000-000000000000';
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
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: `10.19.0.${++ip}` });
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

const img = { image: 'aGVsbG8=', mediaType: 'image/jpeg' };
const call = {
  bill_scan: (b: string, h: Record<string, string>) => app.inject({ method: 'POST', url: `/v1/businesses/${b}/scan-bill`, headers: h, payload: { ...img, kind: 'purchase' } }),
  sale_scan: (b: string, h: Record<string, string>) => app.inject({ method: 'POST', url: `/v1/businesses/${b}/scan-bill`, headers: h, payload: { ...img, kind: 'sale' } }),
  product: (b: string, h: Record<string, string>) => app.inject({ method: 'POST', url: `/v1/businesses/${b}/read-product`, headers: h, payload: img }),
  order: (b: string, h: Record<string, string>) => app.inject({ method: 'POST', url: `/v1/businesses/${b}/read-order`, headers: h, payload: { text: '2 kg rice', source: 'text' } }),
  voice: (b: string, h: Record<string, string>) => app.inject({ method: 'POST', url: `/v1/businesses/${b}/read-order`, headers: h, payload: { text: '2 kg rice', source: 'voice' } }),
};
const consent = async (b: string, h: Record<string, string>, keepInput = false) =>
  app.inject({ method: 'POST', url: `/v1/businesses/${b}/ai/consent`, headers: h, payload: { keepInput, version: (await ai.consentTerms()).version } });
const summary = async (b: string, h: Record<string, string>) => (await app.inject({ method: 'GET', url: `/v1/businesses/${b}/ai`, headers: h })).json();
const callsOf = (b: string) => database.db.select().from(aiCalls).where(eq(aiCalls.businessId, b));

describe('R18 regression: reading the AI usage', () => {
  it('adds up tokens across steps and prices cache reads and writes', () => {
    const m = metaOf({
      id: 'msg_1',
      model: 'claude-sonnet-5-5',
      _request_id: 'req_1',
      usage: { iterations: [{ input_tokens: 100, output_tokens: 10, model: 'claude-haiku-5-5' }, { input_tokens: 200, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 400 }] },
    });
    expect(m.requestId).toBe('req_1');
    expect(m.usage).toEqual([
      { model: 'claude-haiku-5-5', input: 100, output: 10, cacheRead: 0, cacheWrite: 0 },
      { model: 'claude-sonnet-5-5', input: 200, output: 20, cacheRead: 1000, cacheWrite: 400 },
    ]);
    expect(metaOf({ id: 'msg_2', model: 'x', usage: { input_tokens: 'bad' } }).usage[0]).toMatchObject({ input: 0, output: 0 });
    // Sonnet: 1,000,000 cache-read tokens = 0.1 × $2 = $0.20 = ₹17.60; cache write 1.25 × $2 = $2.50 = ₹220.
    expect(costCentiPaise({ usage: [{ model: 'claude-sonnet-5-5', input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 }], requestId: null }, AI_DEFAULTS)).toBe(176_000);
    expect(costCentiPaise({ usage: [{ model: 'claude-sonnet-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 1_000_000 }], requestId: null }, AI_DEFAULTS)).toBe(2_200_000);
    // An unknown model is priced as Sonnet, never free.
    expect(costCentiPaise({ usage: [{ model: 'some-new-model', input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }], requestId: null }, AI_DEFAULTS)).toBe(1_760_000);
    expect(costCentiPaise(undefined, AI_DEFAULTS)).toBe(0);
  });
});

describe('R18 regression: shadow mode', () => {
  it('records all five features free, keeps the daily scan cap, and lifts the cap once credits are on', async () => {
    await ai.saveSettings({ enabled: false }, SYS);
    const { biz, oH } = await store('987190000');
    for (const f of ['bill_scan', 'sale_scan', 'order', 'voice'] as const) {
      const r = await call[f](biz.id, oH);
      expect(r.statusCode, f).toBe(200);
      expect(r.json().ai, f).toMatchObject({ charged: 0 });
    }
    // SCAN_PER_DAY is 2: two scans today already, so the photo read is capped.
    expect((await call.product(biz.id, oH)).statusCode).toBe(429);
    const rows = await callsOf(biz.id);
    expect(rows.map((c) => c.feature).sort()).toEqual(['bill_scan', 'order', 'sale_scan', 'voice']);
    expect(rows.every((c) => c.result === 'free' && c.halves === 3)).toBe(true);
    expect((await summary(biz.id, oH)).balance).toMatchObject({ total: 5 });

    await ai.saveSettings({ enabled: true }, SYS);
    await consent(biz.id, oH);
    expect((await call.product(biz.id, oH)).statusCode).toBe(200);
  });
});

describe('R18 regression: credits on', () => {
  it('charges every feature by its real cost and returns the new balance', async () => {
    await ai.saveSettings({ enabled: true }, SYS);
    const { biz, oH, ownerId } = await store('987191000');
    await ai.addCredits({ owner: ownerId, credits: 20, kind: 'add', addType: 'goodwill', reason: 'test' });
    expect((await consent(biz.id, oH)).statusCode).toBe(200);
    let total = 25;
    for (const f of ['bill_scan', 'sale_scan', 'product', 'order', 'voice'] as const) {
      const r = await call[f](biz.id, oH);
      expect(r.statusCode, f).toBe(200);
      total -= 1.5;
      expect(r.json().ai, f).toMatchObject({ charged: 1.5, balance: { total } });
    }
    const rows = await callsOf(biz.id);
    expect(rows.map((c) => c.feature).sort()).toEqual(['bill_scan', 'order', 'product', 'sale_scan', 'voice']);
    expect(rows.every((c) => c.result === 'charged' && c.requestId === 'req_reg' && c.userId === ownerId)).toBe(true);
    const used = await database.db.select().from(aiLedger).where(and(eq(aiLedger.ownerUserId, ownerId), eq(aiLedger.kind, 'use')));
    expect(used.reduce((n, l) => n + l.halves, 0)).toBe(-15);
    expect((await summary(biz.id, oH)).balance.total).toBe(17.5);
  });

  it('never charges a refused, unreadable or failed call, but records each with its tokens', async () => {
    const { biz, oH, ownerId } = await store('987192000');
    await ai.addCredits({ owner: ownerId, credits: 20, kind: 'add', addType: 'goodwill', reason: 'test' });
    await consent(biz.id, oH);
    mode = 'refuse';
    expect((await call.order(biz.id, oH)).json().error).toBe('read_failed');
    mode = 'unreadable';
    expect((await call.product(biz.id, oH)).json().error).toBe('scan_failed');
    mode = 'down';
    expect((await call.bill_scan(biz.id, oH)).statusCode).toBe(502);
    const rows = await callsOf(biz.id);
    expect(rows.map((c) => c.result).sort()).toEqual(['failed', 'failed', 'refused']);
    expect(rows.every((c) => c.halves === 0)).toBe(true);
    expect(rows.filter((c) => c.costCentiPaise > 0)).toHaveLength(2);
    expect((await summary(biz.id, oH)).balance.total).toBe(25);
  });

  it('uses free, then given, then bought credits; a last call may dip below zero, then AI stops', async () => {
    await ai.saveSettings({ spike: { ...AI_DEFAULTS.spike, burstCalls: 100 } }, SYS);
    const { biz, oH, ownerId } = await store('987193000');
    const until = new Date(Date.now() + 200 * 86_400_000);
    await database.db.insert(subscriptions).values({ businessId: biz.id, planId: 'dukan', periodEnd: until }).onConflictDoUpdate({ target: subscriptions.businessId, set: { planId: 'dukan', periodEnd: until } });
    await ai.addCredits({ owner: ownerId, credits: 1, kind: 'purchase' });
    await consent(biz.id, oH);
    // Free 10 + welcome 5 + bought 1 = 16 credits; ten scans use 15.
    expect((await summary(biz.id, oH)).balance).toMatchObject({ free: 10, bonus: 5, paid: 1, total: 16 });
    for (let i = 0; i < 10; i++) expect((await call.sale_scan(biz.id, oH)).statusCode).toBe(200);
    expect((await summary(biz.id, oH)).balance).toMatchObject({ free: 0, bonus: 0, paid: 1 });
    // A scan needs at least 2 credits, a message order 1: the order goes ahead and costs 1½.
    expect((await call.sale_scan(biz.id, oH)).statusCode).toBe(402);
    expect((await call.order(biz.id, oH)).json().ai).toMatchObject({ charged: 1.5, balance: { paid: -0.5, total: -0.5 } });
    const stop = await call.voice(biz.id, oH);
    expect(stop.statusCode).toBe(402);
    expect(stop.json()).toMatchObject({ error: 'ai_credits', balance: { total: -0.5 } });
    const pools = (await database.db.select().from(aiLedger).where(and(eq(aiLedger.ownerUserId, ownerId), eq(aiLedger.kind, 'use')))).reduce<Record<string, number>>(
      (a, l) => ({ ...a, [l.pool]: (a[l.pool] ?? 0) + l.halves }),
      {},
    );
    expect(pools).toEqual({ free: -20, bonus: -10, paid: -3 });
    // Buying more covers the minus first.
    await ai.addCredits({ owner: ownerId, credits: 25, kind: 'purchase' });
    expect((await summary(biz.id, oH)).balance.total).toBe(24.5);
    await ai.saveSettings({ spike: AI_DEFAULTS.spike }, SYS);
  });

  it('lets ApnaGalla turn AI off for an account (even in shadow mode) and back on', async () => {
    const { biz, oH, sH } = await store('987194000');
    await consent(biz.id, oH);
    const admin = bearer((await login('9871899991', 'web')).accessToken);
    const set = (status: string) => app.inject({ method: 'POST', url: `/v1/admin/sellers/${biz.id}/ai-status`, headers: admin, payload: { status, reason: 'Regression test' } });
    expect((await set('off')).statusCode).toBe(200);
    for (const f of ['sale_scan', 'product', 'order', 'voice'] as const) expect((await call[f](biz.id, oH)).json().error, f).toBe('ai_off');
    expect((await call.order(biz.id, sH)).json().error).toBe('ai_off');
    await ai.saveSettings({ enabled: false }, SYS);
    expect((await call.order(biz.id, oH)).json().error).toBe('ai_off');
    await ai.saveSettings({ enabled: true }, SYS);
    // The owner cannot switch it back on themselves, whether ApnaGalla turned it off or paused it.
    const itWasUs = () => app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/pause-answer`, headers: oH, payload: { itWasUs: true } });
    await itWasUs();
    expect((await summary(biz.id, oH)).status).toBe('off');
    expect((await set('paused')).statusCode).toBe(200);
    expect((await call.order(biz.id, oH)).json()).toMatchObject({ error: 'ai_paused', paused: { rule: 'admin', reason: 'Regression test' } });
    expect((await itWasUs()).json().error).toBe('ai_paused_by_apnagalla');
    expect((await summary(biz.id, oH)).status).toBe('paused');
    expect((await set('active')).statusCode).toBe(200);
    expect((await call.order(biz.id, oH)).statusCode).toBe(200);
    // A seller cannot reach the admin route.
    expect((await app.inject({ method: 'POST', url: `/v1/admin/sellers/${biz.id}/ai-status`, headers: oH, payload: { status: 'active', reason: 'Me again' } })).statusCode).toBe(403);
  });

  it('holds staff to the owner’s daily limit and shows staff only their own uses, without costs', async () => {
    const { biz, oH, sH, ownerId, staffId } = await store('987195000');
    await ai.addCredits({ owner: ownerId, credits: 20, kind: 'add', addType: 'goodwill', reason: 'test' });
    await consent(biz.id, oH);
    await consent(biz.id, sH);
    expect((await app.inject({ method: 'PUT', url: `/v1/businesses/${biz.id}/ai/staff/${staffId}`, headers: oH, payload: { dailyCredits: 2 } })).statusCode).toBe(200);
    expect((await call.order(biz.id, sH)).statusCode).toBe(200);
    expect((await call.voice(biz.id, sH)).statusCode).toBe(200);
    const over = await call.order(biz.id, sH);
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toBe('ai_staff');
    // The owner is not limited.
    expect((await call.order(biz.id, oH)).statusCode).toBe(200);

    const mine = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/history`, headers: sH })).json();
    expect(mine.calls).toHaveLength(2);
    expect(mine.calls.every((c: { userId: string }) => c.userId === staffId)).toBe(true);
    expect(mine.moves).toEqual([]);
    const all = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/history`, headers: oH })).json();
    expect(all.calls).toHaveLength(3);
    const ownerCall = all.calls.find((c: { userId: string }) => c.userId === ownerId);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/calls/${ownerCall.id}`, headers: sH })).statusCode).toBe(404);
    const own = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/calls/${mine.calls[0].id}`, headers: sH })).json();
    expect(own).toMatchObject({ feature: expect.any(String), credits: 1.5 });
    expect(own.costCentiPaise).toBeUndefined();
    expect(own.tokens).toBeUndefined();

    // Another account cannot open this call, even through its own store.
    const other = await store('987196000');
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${other.biz.id}/ai/calls/${ownerCall.id}`, headers: other.oH })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/calls/${ownerCall.id}`, headers: other.oH })).statusCode).toBe(403);
  });

  it('keeps what was sent only with consent, and deletes it after 30 days', async () => {
    const { biz, oH, ownerId } = await store('987197000');
    await ai.addCredits({ owner: ownerId, credits: 20, kind: 'add', addType: 'goodwill', reason: 'test' });
    await consent(biz.id, oH, true);
    const r = await call.order(biz.id, oH);
    expect(r.statusCode).toBe(200);
    const [c] = await callsOf(biz.id);
    expect(c!.inputKept).toBe(true);
    const detail = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/calls/${c!.id}`, headers: oH })).json();
    expect(detail.input).toMatchObject({ text: '2 kg rice' });
    // Turned off: the next use is not kept.
    await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/keep-input`, headers: oH, payload: { keepInput: false } });
    await call.order(biz.id, oH);
    expect((await database.db.select().from(aiInputs).where(eq(aiInputs.callId, c!.id))).length).toBe(1);
    expect((await callsOf(biz.id)).filter((x) => x.inputKept)).toHaveLength(1);
    // A fresh service has not swept yet; 31 days on, the input is gone.
    await new AiCreditService(database.db).sweep(new Date(Date.now() + 31 * 86_400_000));
    expect((await database.db.select().from(aiInputs).where(eq(aiInputs.callId, c!.id))).length).toBe(0);
    const later = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/ai/calls/${c!.id}`, headers: oH })).json();
    expect(later.input).toBeNull();
  });

  it('asks for consent again after a price change', async () => {
    const { biz, oH, ownerId } = await store('987198000');
    await ai.addCredits({ owner: ownerId, credits: 20, kind: 'add', addType: 'goodwill', reason: 'test' });
    await consent(biz.id, oH);
    expect((await call.order(biz.id, oH)).statusCode).toBe(200);
    expect((await call.order(biz.id, oH)).statusCode).toBe(200);
    const admin = bearer((await login('9871899991', 'web')).accessToken);
    const before = (await ai.consentTerms()).version;
    expect((await app.inject({ method: 'PUT', url: '/v1/admin/ai/settings', headers: admin, payload: { pricePerCreditPaise: 500 } })).statusCode).toBe(200);
    const asked = await call.order(biz.id, oH);
    expect(asked.statusCode).toBe(403);
    expect(asked.json()).toMatchObject({ error: 'ai_consent', terms: { version: before + 1, pricePerCreditPaise: 500 } });
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/consent`, headers: oH, payload: { keepInput: false, version: before } })).json().error).toBe('ai_terms_changed');
    await consent(biz.id, oH);
    expect((await call.order(biz.id, oH)).statusCode).toBe(200);
    await app.inject({ method: 'PUT', url: '/v1/admin/ai/settings', headers: admin, payload: { pricePerCreditPaise: 400 } });
  });
});
