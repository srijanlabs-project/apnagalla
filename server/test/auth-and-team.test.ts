import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_OWNED_STORES, normalizeIndianMobile, type MeResponse, type SessionDto, type TeamResponse, type VerifyOtpResponse } from '@invoice/shared';
import { buildApp } from '../src/app';
import { eq } from 'drizzle-orm';
import { openDatabase, type Database } from '../src/db/client';
import { otpRequests } from '../src/db/schema';
import { loadEnv } from '../src/env';
import type { OtpSender } from '../src/sms';

/** Captures codes instead of sending SMS. */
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
let ipCounter = 0;

beforeAll(async () => {
  const env = loadEnv({ NODE_ENV: 'test', JWT_SECRET: 'test-secret-test-secret-test-secret-123', OTP_FIXED_CODE: '' });
  database = await openDatabase({ pgliteDir: 'memory://' });
  await database.migrate(path.resolve(__dirname, '../drizzle'));
  app = await buildApp({ env, database, otpSender: sender, logger: false });
  // Embedded Postgres (PGlite) can take >10 s to boot on a busy machine.
}, 60_000);

afterAll(async () => {
  await app?.close();
  await database?.close();
});

async function login(phone: string, client: 'mobile' | 'web' = 'mobile'): Promise<VerifyOtpResponse> {
  // A distinct IP per login keeps the per-IP limit out of unrelated tests.
  const ip = `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
  // Tests log the same number in several times; skip the 30 s resend cooldown.
  await database.db.delete(otpRequests).where(eq(otpRequests.phone, normalizeIndianMobile(phone)!));
  const r1 =await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: ip });
  expect(r1.statusCode).toBe(200);
  const e164 = normalizeIndianMobile(phone)!;
  const code = sender.last.get(e164)!;
  const r2 = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code, deviceName: `test ${client}`, client } });
  expect(r2.statusCode).toBe(200);
  return r2.json();
}

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

describe('OTP login', () => {
  it('rejects an invalid phone number', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '12345' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('validation');
  });

  it('logs in, normalises the phone and returns an empty profile', async () => {
    const res = await login('98765 43210');
    expect(res.me.user.phone).toBe('+919876543210');
    expect(res.me.memberships).toEqual([]);
    expect(res.accessToken).toBeTruthy();
  });

  it('enforces a resend cooldown', async () => {
    const payload = { phone: '9000000001' };
    expect((await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload })).statusCode).toBe(200);
    const again = await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload });
    expect(again.statusCode).toBe(429);
    expect(again.headers['retry-after']).toBeDefined();
  });

  it('rejects a wrong code and locks after 5 attempts', async () => {
    const phone = '9000000002';
    await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
    const real = sender.last.get('+919000000002')!;
    const wrong = real === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: wrong } });
      expect(r.statusCode).toBe(400);
    }
    const r = await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: real } });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('otp_locked');
  });

  it('does not accept the same code twice', async () => {
    const phone = '9000000003';
    await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone } });
    const code = sender.last.get('+919000000003')!;
    expect((await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code } })).statusCode).toBe(400);
  });

  it('rotates refresh tokens and kills the session on logout', async () => {
    const { refreshToken } = await login('9000000004');
    const r1 = await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });
    expect(r1.statusCode).toBe(200);
    // Old refresh token no longer works.
    expect((await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } })).statusCode).toBe(401);

    const { accessToken } = r1.json();
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(accessToken) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: bearer(accessToken) })).statusCode).toBe(204);
    // Access token is refused immediately after logout, not after it expires.
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(accessToken) })).statusCode).toBe(401);
  });

  it('requires auth', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/me' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer('garbage') })).statusCode).toBe(401);
  });
});

describe('business and team', () => {
  it('owner creates a business, invites staff, staff accepts; roles are enforced', async () => {
    const owner = await login('9100000001');
    const ownerH = bearer(owner.accessToken);

    const nameRes = await app.inject({ method: 'PATCH', url: '/v1/me', headers: ownerH, payload: { name: 'Asha' } });
    expect(nameRes.json<MeResponse>().user.name).toBe('Asha');

    const bizRes = await app.inject({ method: 'POST', url: '/v1/businesses', headers: ownerH, payload: { name: 'Asha Traders', city: 'Pune' } });
    expect(bizRes.statusCode).toBe(201);
    const biz = bizRes.json();


    const inv = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/invites`, headers: ownerH, payload: { phone: '9100000002' } });
    expect(inv.statusCode).toBe(201);
    const dup = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/invites`, headers: ownerH, payload: { phone: '+91 91000 00002' } });
    expect(dup.statusCode).toBe(409);

    const staff = await login('9100000002');
    expect(staff.me.invites).toHaveLength(1);
    expect(staff.me.invites[0]!.businessName).toBe('Asha Traders');
    expect(staff.me.invites[0]!.invitedByName).toBe('Asha');

    const staffH = bearer(staff.accessToken);
    const accepted = await app.inject({ method: 'POST', url: `/v1/invites/${staff.me.invites[0]!.id}/accept`, headers: staffH });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json<MeResponse>().memberships).toEqual([
      { businessId: biz.id, businessName: 'Asha Traders', businessCity: 'Pune', businessState: null, role: 'staff', active: true, seriesCode: 'B', suspended: false, permissions: null },
    ]);

    // Staff can read the business but not manage the team.
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}`, headers: staffH })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/team`, headers: staffH })).statusCode).toBe(403);
    expect(
      (await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/invites`, headers: staffH, payload: { phone: '9100000009' } })).statusCode,
    ).toBe(403);

    const team = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/team`, headers: ownerH })).json<TeamResponse>();
    expect(team.members.map((m) => m.role)).toEqual(['owner', 'staff']);
    expect(team.invites).toEqual([]);

    // Owner can't remove themselves; can remove staff, who then loses access.
    expect((await app.inject({ method: 'DELETE', url: `/v1/businesses/${biz.id}/members/${owner.me.user.id}`, headers: ownerH })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/v1/businesses/${biz.id}/members/${staff.me.user.id}`, headers: ownerH })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}`, headers: staffH })).statusCode).toBe(403);
  });

  it('an outsider cannot see another business', async () => {
    const a = await login('9200000001');
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: bearer(a.accessToken), payload: { name: 'A Co' } })).json();
    const b = await login('9200000002');
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}`, headers: bearer(b.accessToken) })).statusCode).toBe(403);
  });

  it('an invite can only be accepted by the invited number', async () => {
    const a = await login('9300000001');
    const aH = bearer(a.accessToken);
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: aH, payload: { name: 'B Co' } })).json();
    const inv = (await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/invites`, headers: aH, payload: { phone: '9300000002' } })).json();
    const intruder = await login('9300000003');
    const r = await app.inject({ method: 'POST', url: `/v1/invites/${inv.id}/accept`, headers: bearer(intruder.accessToken) });
    expect(r.statusCode).toBe(404);
  });
});

const createStore = async (h: Record<string, string>, name: string) => {
  const r = await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name } });
  expect(r.statusCode).toBe(201);
  return r.json<{ id: string }>();
};

describe('multiple stores', () => {
  it('an owner runs several stores and one staff member works in two of them', async () => {
    const owner = await login('9400000001');
    const oH = bearer(owner.accessToken);
    const s1 = await createStore(oH, 'Shop One');
    const s2 = await createStore(oH, 'Shop Two');
    const me = (await app.inject({ method: 'GET', url: '/v1/me', headers: oH })).json<MeResponse>();
    expect(me.memberships.map((m) => [m.businessName, m.role])).toEqual([
      ['Shop One', 'owner'],
      ['Shop Two', 'owner'],
    ]);

    for (const s of [s1, s2]) {
      expect((await app.inject({ method: 'POST', url: `/v1/businesses/${s.id}/invites`, headers: oH, payload: { phone: '9400000002' } })).statusCode).toBe(201);
    }
    const staff = await login('9400000002');
    const sH = bearer(staff.accessToken);
    for (const inv of staff.me.invites) {
      expect((await app.inject({ method: 'POST', url: `/v1/invites/${inv.id}/accept`, headers: sH })).statusCode).toBe(200);
    }
    const staffMe = (await app.inject({ method: 'GET', url: '/v1/me', headers: sH })).json<MeResponse>();
    expect(staffMe.memberships.map((m) => m.businessId).sort()).toEqual([s1.id, s2.id].sort());
    expect(staffMe.memberships.every((m) => m.role === 'staff' && m.active)).toBe(true);

    // Staff can create their own store and be owner there, while staying staff elsewhere.
    const own = await createStore(sH, 'Staff Side Shop');
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${own.id}/team`, headers: sH })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${s1.id}/team`, headers: sH })).statusCode).toBe(403);
  });

  it('limits how many stores one person can own', async () => {
    const owner = await login('9400000003');
    const h = bearer(owner.accessToken);
    for (let i = 0; i < MAX_OWNED_STORES; i++) await createStore(h, `Store ${i}`);
    const over = await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name: 'One too many' } });
    expect(over.statusCode).toBe(409);
    expect(over.json().error).toBe('store_limit');
  });

  it('owner pauses and restores a staff member, per store', async () => {
    const owner = await login('9400000011');
    const oH = bearer(owner.accessToken);
    const a = await createStore(oH, 'Paint A');
    const b = await createStore(oH, 'Paint B');
    for (const s of [a, b]) await app.inject({ method: 'POST', url: `/v1/businesses/${s.id}/invites`, headers: oH, payload: { phone: '9400000012' } });
    const staff = await login('9400000012');
    const sH = bearer(staff.accessToken);
    for (const inv of staff.me.invites) await app.inject({ method: 'POST', url: `/v1/invites/${inv.id}/accept`, headers: sH });

    const paused = await app.inject({ method: 'POST', url: `/v1/businesses/${a.id}/members/${staff.me.user.id}/deactivate`, headers: oH });
    expect(paused.statusCode).toBe(200);
    expect(paused.json<TeamResponse>().members.find((m) => m.role === 'staff')!.active).toBe(false);

    // Refused at once in store A, still fine in store B.
    const refused = await app.inject({ method: 'GET', url: `/v1/businesses/${a.id}`, headers: sH });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe('member_inactive');
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${b.id}`, headers: sH })).statusCode).toBe(200);
    const me = (await app.inject({ method: 'GET', url: '/v1/me', headers: sH })).json<MeResponse>();
    expect(me.memberships.find((m) => m.businessId === a.id)!.active).toBe(false);

    // Re-inviting a paused member points the owner to "turn access back on".
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${a.id}/invites`, headers: oH, payload: { phone: '9400000012' } })).statusCode).toBe(409);

    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${a.id}/members/${staff.me.user.id}/activate`, headers: oH })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/v1/businesses/${a.id}`, headers: sH })).statusCode).toBe(200);

    // The owner can't be paused, and staff can't pause anyone.
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${a.id}/members/${owner.me.user.id}/deactivate`, headers: oH })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${a.id}/members/${owner.me.user.id}/deactivate`, headers: sH })).statusCode).toBe(403);
  });
});

describe('devices', () => {
  it('a new phone login signs the old phone out; the web stays signed in', async () => {
    const first = await login('9500000001', 'mobile');
    const web = await login('9500000001', 'web');
    const second = await login('9500000001', 'mobile');

    const old = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(first.accessToken) });
    expect(old.statusCode).toBe(401);
    expect(old.json().error).toBe('signed_in_elsewhere');
    const oldRefresh = await app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: first.refreshToken } });
    expect(oldRefresh.statusCode).toBe(401);
    expect(oldRefresh.json().error).toBe('signed_in_elsewhere');

    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(web.accessToken) })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(second.accessToken) })).statusCode).toBe(200);
  });

  it('lists my devices and signs one out remotely', async () => {
    const phone = await login('9500000002', 'mobile');
    const web = await login('9500000002', 'web');
    const list = (await app.inject({ method: 'GET', url: '/v1/me/sessions', headers: bearer(phone.accessToken) })).json<SessionDto[]>();
    expect(list.map((s) => s.client).sort()).toEqual(['mobile', 'web']);
    expect(list.find((s) => s.current)!.client).toBe('mobile');

    const webSession = list.find((s) => s.client === 'web')!;
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/sessions/${webSession.id}`, headers: bearer(phone.accessToken) })).statusCode).toBe(204);
    const gone = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(web.accessToken) });
    expect(gone.statusCode).toBe(401);
    expect(gone.json().error).toBe('signed_out_remotely');

    // Someone else's device can't be signed out.
    const other = await login('9500000003', 'mobile');
    const otherSession = (await app.inject({ method: 'GET', url: '/v1/me/sessions', headers: bearer(other.accessToken) })).json<SessionDto[]>()[0]!;
    expect((await app.inject({ method: 'DELETE', url: `/v1/me/sessions/${otherSession.id}`, headers: bearer(phone.accessToken) })).statusCode).toBe(404);
  });
});

describe('delete my account (R12)', () => {
  it('needs DELETE typed to confirm', async () => {
    const a = await login('9811100001');
    const r = await app.inject({ method: 'DELETE', url: '/v1/me', headers: bearer(a.accessToken), payload: { confirm: 'yes' } });
    expect(r.statusCode).toBe(400);
  });

  it('empties owned stores, signs out, and frees the number', async () => {
    const a = await login('9811100002');
    const h = bearer(a.accessToken);
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name: 'Gone Traders' } })).json();
    const id = 'cust-1';
    const push = await app.inject({
      method: 'POST',
      url: `/v1/businesses/${biz.id}/sync/push`,
      headers: h,
      payload: { changes: [{ table: 'customers', id, data: { id, name: 'Ravi', billingAddress: {}, openingBalance: 0, updatedAt: new Date().toISOString() } }] },
    });
    expect(push.statusCode).toBe(200);

    const del = await app.inject({ method: 'DELETE', url: '/v1/me', headers: h, payload: { confirm: 'DELETE' } });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ deleted: true, storesDeleted: 1 });

    // The old session no longer works.
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: h })).statusCode).toBe(401);
    // The same number can sign up again, as a new person with no stores.
    const again = await login('9811100002');
    expect(again.me.memberships).toEqual([]);
    expect(again.me.user.id).not.toBe(a.me.user.id);
  });

  it('works from the public web page with a sign-in code', async () => {
    const a = await login('9811100003');
    await app.inject({ method: 'POST', url: '/v1/businesses', headers: bearer(a.accessToken), payload: { name: 'Web Gone' } });
    const page = await app.inject({ method: 'GET', url: '/delete-account' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Delete your account');

    const e164 = normalizeIndianMobile('9811100003')!;
    await database.db.delete(otpRequests).where(eq(otpRequests.phone, e164));
    await app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: '9811100003' }, remoteAddress: '10.9.9.9' });
    const wrong = await app.inject({ method: 'POST', url: '/v1/auth/delete-account', payload: { phone: '9811100003', code: '000000' } });
    expect(wrong.statusCode).toBeGreaterThanOrEqual(400);
    const ok = await app.inject({ method: 'POST', url: '/v1/auth/delete-account', payload: { phone: '9811100003', code: sender.last.get(e164)! } });
    expect(ok.json()).toEqual({ deleted: true, storesDeleted: 1 });
  });
});

describe('bill and khata links (R13)', () => {
  const store = { name: 'Asha <Traders>', phone: '9876543210' };
  const bill = { store, upi: { id: 'asha@upi', name: 'Asha' }, number: 'A-12', date: '2026-12-04', customer: 'Hotel Raj', lines: [{ name: 'Rice', qty: 2, unit: 'kg', amount: 12000 }], subtotal: 12000, tax: 0, total: 12000, paid: 2000, due: 10000 };

  it('saves a bill snapshot as a link that opens without a login, with a UPI pay button', async () => {
    const a = await login('9200000301');
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: bearer(a.accessToken), payload: { name: 'Asha Traders' } })).json();
    const r = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/links`, headers: bearer(a.accessToken), payload: { kind: 'bill', refId: 'inv-1', data: bill } });
    expect(r.statusCode).toBe(200);
    const { token, url } = r.json();
    expect(url).toMatch(new RegExp(`/p/${token}$`));
    const page = await app.inject({ method: 'GET', url: `/p/${token}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Asha &lt;Traders&gt;'); // escaped
    expect(page.body).toContain('upi://pay?pa=asha%40upi');
    expect(page.body).toContain('am=100.00');
    // The same bill keeps its link; the snapshot is refreshed.
    const again = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/links`, headers: bearer(a.accessToken), payload: { kind: 'bill', refId: 'inv-1', data: { ...bill, paid: 12000, due: 0 } } });
    expect(again.json().token).toBe(token);
    expect((await app.inject({ method: 'GET', url: `/p/${token}` })).body).toContain('Paid in full');
    // Ledger link.
    const led = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/links`, headers: bearer(a.accessToken), payload: { kind: 'ledger', refId: 'c1', data: { store, upi: null, customer: 'Hotel Raj', asOn: '2026-12-04', balance: 5000, rows: [{ date: '2026-12-01', text: 'Bill A-1', debit: 5000, credit: 0, balance: 5000 }] } } });
    expect((await app.inject({ method: 'GET', url: `/p/${led.json().token}` })).body).toContain('to pay');
  });

  it('only members make links; unknown links say expired', async () => {
    const a = await login('9200000302');
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: bearer(a.accessToken), payload: { name: 'X Co' } })).json();
    const b = await login('9200000303');
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/links`, headers: bearer(b.accessToken), payload: { kind: 'bill', refId: 'x', data: bill } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/p/notARealToken123' })).statusCode).toBe(404);
  });
});

describe('open API and webhooks (R15)', () => {
  it('owner makes a key that reads the store’s customers; a removed key stops working', async () => {
    const a = await login('9200000401');
    const h = bearer(a.accessToken);
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name: 'Api Traders' } })).json();
    const push = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/sync/push`, headers: h, payload: { changes: [{ table: 'customers', id: 'c-api', data: { id: 'c-api', name: 'Ravi', billingAddress: {}, openingBalance: 0, updatedAt: new Date().toISOString() } }] } });
    expect(push.statusCode).toBe(200);
    const made = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/api-keys`, headers: h, payload: { name: 'Website' } });
    expect(made.statusCode).toBe(201);
    const { key, id } = made.json();
    expect(key).toMatch(/^ag_/);
    const read = await app.inject({ method: 'GET', url: '/v1/open/customers', headers: { authorization: `Bearer ${key}` } });
    expect(read.statusCode).toBe(200);
    expect(read.json().data.map((c: { name: string }) => c.name)).toEqual(['Ravi']);
    // The list shows the key's start only.
    const list = (await app.inject({ method: 'GET', url: `/v1/businesses/${biz.id}/api-keys`, headers: h })).json();
    expect(list.keys[0].prefix).toBe(key.slice(0, 10));
    expect(JSON.stringify(list)).not.toContain(key);
    await app.inject({ method: 'DELETE', url: `/v1/businesses/${biz.id}/api-keys/${id}`, headers: h });
    expect((await app.inject({ method: 'GET', url: '/v1/open/customers', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/open/customers', headers: { authorization: 'Bearer ag_nope' } })).statusCode).toBe(401);
  });

  it('staff cannot make keys; webhooks only go to public https addresses', async () => {
    const a = await login('9200000402');
    const h = bearer(a.accessToken);
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: h, payload: { name: 'Hook Co' } })).json();
    const b = await login('9200000403');
    expect((await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/api-keys`, headers: bearer(b.accessToken), payload: { name: 'x' } })).statusCode).toBe(403);
    for (const url of ['http://example.com/h', 'https://127.0.0.1/h', 'https://localhost/h', 'https://intranet/h']) {
      expect((await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/webhooks`, headers: h, payload: { url, events: ['invoice.saved'] } })).statusCode).toBe(400);
    }
    const ok = await app.inject({ method: 'POST', url: `/v1/businesses/${biz.id}/webhooks`, headers: h, payload: { url: 'https://example.com/hook', events: ['customer.saved'] } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().secret).toMatch(/^whsec_/);
  });

  it('signs each webhook call', async () => {
    const { OpenApiService } = await import('../src/services/openApi');
    const { createHmac } = await import('node:crypto');
    const a = await login('9200000404');
    const biz = (await app.inject({ method: 'POST', url: '/v1/businesses', headers: bearer(a.accessToken), payload: { name: 'Sign Co' } })).json();
    const svc = new OpenApiService(database.db);
    const { secret } = await svc.createWebhook(biz.id, 'https://example.com/h', ['invoice.saved']);
    const calls: { body: string; headers: Record<string, string> }[] = [];
    const fake = (async (_u: string, init: { body: string; headers: Record<string, string> }) => (calls.push(init), new Response('ok'))) as unknown as typeof fetch;
    await svc.notify(biz.id, [{ table: 'invoices', id: 'i1', data: { status: 'draft' } }, { table: 'invoices', id: 'i2', data: { status: 'saved', number: 'A-1' } }], fake);
    expect(calls).toHaveLength(1); // drafts are not bills yet
    const [, ts, sig] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(calls[0]!.headers['x-apnagalla-signature']!)!;
    expect(createHmac('sha256', secret).update(`${ts}.${calls[0]!.body}`).digest('hex')).toBe(sig);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ event: 'invoice.saved', id: 'i2' });
    expect((await svc.listWebhooks(biz.id))[0]!.lastStatus).toBe(200);
  });
});

describe('phone notices without Firebase (R16)', () => {
  const quote = { store: { name: 'Q Co', phone: '' }, upi: null, number: 'E-7', date: '2026-12-04', customer: 'Raj', lines: [{ name: 'Tiles', qty: 10, unit: 'box', amount: 50000 }], subtotal: 50000, tax: 0, total: 50000, paid: 0, due: 50000 };

  it('tells owners about an accepted quote once, and everyone about stock on the way', async () => {
    const a = await login('9200000501');
    const aH = bearer(a.accessToken);
    const main = await createStore(aH, 'Main Shop');
    const branch = await createStore(aH, 'Branch Shop');
    // Staff of the branch.
    const inv = (await app.inject({ method: 'POST', url: `/v1/businesses/${branch.id}/invites`, headers: aH, payload: { phone: '9200000502' } })).json();
    const s = await login('9200000502');
    expect((await app.inject({ method: 'POST', url: `/v1/invites/${inv.id}/accept`, headers: bearer(s.accessToken) })).statusCode).toBe(200);
    const ownerKey = (await app.inject({ method: 'POST', url: '/v1/me/devices', headers: aH, payload: { lang: 'en' } })).json().token as string;
    const staffKey = (await app.inject({ method: 'POST', url: '/v1/me/devices', headers: bearer(s.accessToken), payload: { lang: 'hi' } })).json().token as string;
    expect(ownerKey).toMatch(/^dv_/);

    // A client accepts the branch's quote twice: one notice.
    const { token } = (await app.inject({ method: 'POST', url: `/v1/businesses/${branch.id}/links`, headers: aH, payload: { kind: 'quote', refId: 'est-1', data: quote } })).json();
    for (let i = 0; i < 2; i++) {
      const r = await app.inject({ method: 'POST', url: `/p/${token}/accept`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'name=Raj%20Builders' });
      expect(r.statusCode).toBe(303);
    }
    // The owner sends stock from Main to Branch (two lines, one transfer).
    const at = new Date().toISOString();
    const move = (id: string, itemId: string) => ({ id, itemId, itemName: itemId, qty: 5, kind: 'transfer', reason: 'transfer', date: '2026-12-04', transferId: 'tr-1', otherBusinessId: main.id, inTransit: true, updatedAt: at });
    const push = await app.inject({ method: 'POST', url: `/v1/businesses/${branch.id}/sync/push`, headers: aH, payload: { changes: [{ table: 'stockMoves', id: 'mv1', data: move('mv1', 'rice') }, { table: 'stockMoves', id: 'mv2', data: move('mv2', 'dal') }] } });
    expect(push.json().results.map((r: { status: string }) => r.status)).toEqual(['ok', 'ok']);

    const read = async (key: string, since?: string) => app.inject({ method: 'GET', url: `/v1/notices${since ? `?since=${encodeURIComponent(since)}` : ''}`, headers: { 'x-device-key': key } });
    const owner = (await read(ownerKey)).json();
    const titles = owner.notices.map((n: { title: string }) => n.title).sort();
    expect(titles).toEqual(['Branch Shop: Quote E-7 accepted', 'Branch Shop: Stock on the way']);
    expect(owner.notices.find((n: { title: string; body: string }) => n.title.includes('Stock')).body).toContain('2 items sent from Main Shop');
    // Staff hear about stock, not quotes, in their own language.
    const staff = (await read(staffKey)).json();
    expect(staff.notices.map((n: { title: string }) => n.title)).toEqual(['माल रास्ते में है']);
    // Nothing new since the last check.
    expect((await read(ownerKey, owner.now)).json().notices).toEqual([]);
    // Signed out: the key stops working.
    await app.inject({ method: 'DELETE', url: '/v1/devices/self', headers: { 'x-device-key': ownerKey } });
    expect((await read(ownerKey)).statusCode).toBe(401);
    expect((await read('dv_nope')).statusCode).toBe(401);
  });

  it('warns owners 7, 3, 1 and 0 days before the plan ends', async () => {
    const { NoticeService } = await import('../src/services/notices');
    const a = await login('9200000503');
    const biz = await createStore(bearer(a.accessToken), 'Plan Co');
    let daysLeft = 3;
    const svc = new NoticeService(database.db, async () => ({ state: 'active', until: '2026-12-07', daysLeft }));
    const key = await svc.registerDevice(a.me.user.id, 'en');
    const first = await svc.forDevice(key, null);
    expect(first).toEqual([expect.objectContaining({ id: `plan-${biz.id}-2026-12-07-3`, title: 'Your plan ends in 3 days' })]);
    daysLeft = 5;
    expect(await svc.forDevice(key, null)).toEqual([]);
  });
});
