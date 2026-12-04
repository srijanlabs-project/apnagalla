import { createHmac } from 'node:crypto';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { normalizeIndianMobile, type VerifyOtpResponse } from '@invoice/shared';
import { buildApp } from '../src/app';
import { openDatabase, type Database } from '../src/db/client';
import { otpRequests, platformPayments } from '../src/db/schema';
import { loadEnv } from '../src/env';
import type { OtpSender } from '../src/sms';

/** Razorpay Standard Checkout: order on the server, popup on the page, signature checked on the server. */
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
const KEY_SECRET = 'rzp-test-secret';
const env = loadEnv({
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-test-secret-test-secret-123',
  OTP_FIXED_CODE: '',
  RAZORPAY_KEY_ID: 'rzp_test_key',
  RAZORPAY_KEY_SECRET: KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET: 'whsec',
  PLANS_ENFORCED: 'true',
  PLANS_LAUNCH: '2026-01-01',
});

// Razorpay's Orders API, as seen from the server.
const orders: { amount: number; receipt: string; notes: Record<string, string> }[] = [];
const realFetch = globalThis.fetch;
vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === 'https://api.razorpay.com/v1/orders') {
    expect(String((init?.headers as Record<string, string>).authorization)).toBe(`Basic ${Buffer.from(`rzp_test_key:${KEY_SECRET}`).toString('base64')}`);
    const body = JSON.parse(String(init?.body));
    orders.push(body);
    return new Response(JSON.stringify({ id: `order_T${orders.length}`, amount: body.amount, currency: 'INR', status: 'created' }), { status: 200 });
  }
  if (url === 'https://api.razorpay.com/v1/payment_links') return new Response(JSON.stringify({ id: 'plink_T1', short_url: 'https://rzp.io/l/T1' }), { status: 200 });
  return realFetch(input, init);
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

async function login(phone: string, client: 'mobile' | 'web' = 'web'): Promise<VerifyOtpResponse> {
  await database.db.delete(otpRequests).where(eq(otpRequests.phone, normalizeIndianMobile(phone)!));
  await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: `10.9.0.${++ip}` });
  return (await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: sender.last.get(normalizeIndianMobile(phone)!)!, client } })).json();
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const sign = (orderId: string, paymentId: string, secret = KEY_SECRET) => createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

describe('Razorpay Standard Checkout', () => {
  const newStore = async (h: Record<string, string>, name: string) => (await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name } })).json<{ id: string }>();
  const statusOf = async (id: string, h: Record<string, string>) => (await app.inject({ method: 'GET', url: `/v1/businesses/${id}/billing`, headers: h })).json().status;
  const pay = (id: string, h: Record<string, string>, how?: 'link' | 'checkout') =>
    app.inject({ method: 'POST', url: `/v1/businesses/${id}/billing/pay`, headers: h, payload: { planId: 'dukan', period: '12', how } });
  const verify = (id: string, h: Record<string, string>, payload: object) => app.inject({ method: 'POST', url: `/v1/businesses/${id}/billing/verify`, headers: h, payload });

  it('makes an order for the popup; only a correctly signed result for this store marks the plan paid, once', async () => {
    const oH = bearer((await login('9870420101')).accessToken);
    const biz = await newStore(oH, 'Checkout Shop');

    // Without "how" the server still makes a payment link (older apps keep working).
    expect((await pay(biz.id, oH)).json()).toEqual({ url: 'https://rzp.io/l/T1' });

    const start = (await pay(biz.id, oH, 'checkout')).json();
    expect(start).toEqual({ checkout: { keyId: 'rzp_test_key', orderId: 'order_T1', amount: 236000, currency: 'INR', description: expect.stringContaining('ApnaGalla dukan') } });
    expect(orders[0]).toMatchObject({ amount: 236000, currency: 'INR', notes: { businessId: biz.id, planId: 'dukan', period: '12' } });
    expect(orders[0]!.receipt.length).toBeLessThanOrEqual(40);

    // A forged or wrong signature is refused, and nothing changes.
    expect((await verify(biz.id, oH, { orderId: 'order_T1', paymentId: 'pay_1', signature: sign('order_T1', 'pay_1', 'wrong') })).statusCode).toBe(400);
    expect((await verify(biz.id, oH, { orderId: 'order_T1', paymentId: 'pay_2', signature: sign('order_T1', 'pay_1') })).statusCode).toBe(400);
    expect((await verify(biz.id, oH, { orderId: 'order_T1', paymentId: 'pay_1', signature: 'nothex' })).statusCode).toBe(400);
    expect((await statusOf(biz.id, oH)).state).toBe('trial');

    // Another store's owner can't use this order, even with a good signature.
    const otherH = bearer((await login('9870420102')).accessToken);
    const other = await newStore(otherH, 'Other Shop');
    expect((await verify(other.id, otherH, { orderId: 'order_T1', paymentId: 'pay_1', signature: sign('order_T1', 'pay_1') })).statusCode).toBe(400);
    // Staff and strangers can't verify for the store.
    expect((await verify(biz.id, otherH, { orderId: 'order_T1', paymentId: 'pay_1', signature: sign('order_T1', 'pay_1') })).statusCode).toBe(403);

    // The right signature: paid, plan extended, one GST invoice; a repeat changes nothing.
    const good = { orderId: 'order_T1', paymentId: 'pay_1', signature: sign('order_T1', 'pay_1') };
    expect((await verify(biz.id, oH, good)).json()).toEqual({ paid: true });
    expect((await verify(biz.id, oH, good)).json()).toEqual({ paid: true });
    const after = await statusOf(biz.id, oH);
    expect(after).toMatchObject({ state: 'active', planId: 'dukan' });
    expect(after.daysLeft).toBeGreaterThan(360);
    const inv = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/billing/invoices`, headers: oH })).json().invoices;
    expect(inv).toHaveLength(1);
  });

  it('the order.paid webhook marks a checkout payment paid when the page was closed before it reported back', async () => {
    const oH = bearer((await login('9870420103')).accessToken);
    const biz = await newStore(oH, 'Closed Tab Shop');
    const { checkout } = (await pay(biz.id, oH, 'checkout')).json();
    const hook = (body: string, sig = createHmac('sha256', 'whsec').update(body).digest('hex')) =>
      app.inject({ method: 'POST', url: '/v1/billing/razorpay-webhook', headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig }, payload: body });

    const paidEvent = JSON.stringify({ event: 'order.paid', payload: { order: { entity: { id: checkout.orderId } }, payment: { entity: { order_id: checkout.orderId } } } });
    expect((await hook(paidEvent, 'bad')).statusCode).toBe(400);
    expect((await hook(JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { order_id: checkout.orderId } } } }))).json()).toEqual({ result: 'ignored' });
    expect((await statusOf(biz.id, oH)).state).toBe('trial');
    expect((await hook(paidEvent)).json()).toEqual({ result: 'ok' });
    expect((await statusOf(biz.id, oH)).state).toBe('active');

    // payment.captured for the same order (Razorpay sends both): still one payment, one invoice.
    expect((await hook(JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { order_id: checkout.orderId } } } }))).json()).toEqual({ result: 'ok' });
    const rows = await database.db.select().from(platformPayments).where(eq(platformPayments.businessId, biz.id));
    expect(rows.filter((r) => r.status === 'paid')).toHaveLength(1);
  });

  it('AI credits can be bought with the popup on the website', async () => {
    const oH = bearer((await login('9870420104')).accessToken);
    const biz = await newStore(oH, 'Credits Shop');
    const res = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/ai/recharge`, headers: oH, payload: { credits: 100, how: 'checkout' } });
    expect(res.statusCode).toBe(200);
    const { checkout } = res.json();
    expect(orders.at(-1)).toMatchObject({ notes: { planId: 'credits', period: '100' } });
    const good = { orderId: checkout.orderId, paymentId: 'pay_c1', signature: sign(checkout.orderId, 'pay_c1') };
    expect((await verify(biz.id, oH, good)).json()).toEqual({ paid: true });
    const [p] = await database.db.select().from(platformPayments).where(eq(platformPayments.linkId, checkout.orderId));
    expect(p).toMatchObject({ status: 'paid', planId: 'credits' });
    // The seller sees it under Plan and billing → Invoices from ApnaGalla.
    const inv = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/billing/invoices`, headers: oH })).json().invoices;
    expect(inv).toEqual([expect.objectContaining({ planId: 'credits', period: '100', invoiceNo: expect.stringMatching(/^AG\//) })]);
  });
});
