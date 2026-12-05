import { createHash } from 'node:crypto';
import { voucherState } from './services/vouchers';
import { holdCoupon, releaseCoupon } from './services/coupons';
import { privacyPage } from './legal/privacy';
import { deleteAccountPage } from './legal/deleteAccount';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import compress from '@fastify/compress';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { OnlineStoreService, onlineOrderBody } from './services/store';
import { eInvoiceProviderFromEnv, type EInvoiceProvider } from './gst/einvoice';
import { renderStorePage, storeClosed, storeNotFound } from './services/storePage';
import { LinkService, linkBody, linkGone, renderLink, upiPage } from './services/links';
import { centralPricesBody, sendPrices } from './services/centralPrices';
import { OpenApiService, apiKeyBody, webhookBody } from './services/openApi';
import { NoticeService, money } from './services/notices';
import { downloadPage } from './legal/download';
import { and, count, desc, eq, gt, inArray, lt, notInArray, sql } from 'drizzle-orm';
import { appReleases, auditLog, businesses, sessions, syncRecords, users } from './db/schema';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z, ZodError, type ZodType } from 'zod';
import {
  CATALOG_SECTIONS,
  catalogAliasImportBody,
  catalogImportBody,
  type CatalogSection,
  createBusinessBody,
  createInviteBody,
  otpRequestBody,
  otpVerifyBody,
  deleteMeBody,
  deleteAccountBody,
  type AppConfigDto,
  refreshBody,
  reserveNumbersBody,
  returnNumbersBody,
  setSeriesCodeBody,
  couponBody,
  payPlanBody,
  payHow,
  checkoutVerifyBody,
  planBody,
  staffPermissionsBody,
  syncPushBody,
  updateMeBody,
  type ReserveNumbersResponse,
  type SyncPushResponse,
  type VerifyOtpResponse,
  type GstinInfo,
  adminCreateStoreBody,
  suspendStoreBody,
  normalizeIndianMobile,
} from '@invoice/shared';
import { OtpService } from './auth/otp';
import { AdminService } from './services/admin';
import { CatalogService } from './services/catalog';
import { audit } from './services/audit';
import { GstLookupService, createGstProvider, type GstProvider } from './gst/lookup';
import { TokenService, type AuthContext } from './auth/tokens';
import type { Database } from './db/client';
import type { Env } from './env';
import { HttpError, badRequest, forbidden, tooMany, unauthorized } from './errors';
import { ExportService } from './exports/exportService';
import { BillingService, TRIAL_LIMITS } from './billing/billing';
import { homePage } from './marketing/home';
import { CLOUD_PROVIDERS, emailReady, sendEmail, type CloudProvider } from './exports/delivery';
import { ScanError, billScannerFromEnv, type AiOut, type BillScanner, type ScannedBill } from './scan/billScanner';
import { AiCreditService, type AiCtx, type AiFeature, type AiOutcome, type AiSettings } from './services/aiCredits';
import { ADD_TYPES, TEAM_ROLES, TeamService, maskPhone, type Perm, type TeamWho } from './services/team';
import { AdminSellerService } from './services/adminSellers';
import { AccountService } from './services/accounts';
import { SyncService } from './services/sync';
import { createOtpSender, type OtpSender } from './sms';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
    /** R18: the signed-in ApnaGalla team member (admin routes). */
    team?: TeamWho;
  }
}

/** Origins that can always call the API: Capacitor Android WebView and the Vite dev server. */
/** The Android app's own origins (Capacitor WebView). */
const APP_ORIGINS = ['https://localhost', 'http://localhost', 'capacitor://localhost'];
/** Local development only. */
const DEV_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];


declare module 'fastify' {
  interface FastifyInstance {
    /** Registered routes (method + URL pattern). */
    routeList: { method: string; url: string }[];
  }
}

export interface BuildAppOptions {
  env: Env;
  database: Database;
  /** Tests inject a fake sender to capture codes. */
  otpSender?: OtpSender;
  /** Tests inject a fake GST data provider. */
  gstProvider?: GstProvider | null;
  /** Tests inject a fake bill scanner. */
  billScanner?: BillScanner | null;
  /** R10: e-invoice provider (tests pass a fake; null = off; undefined = from env). */
  eInvoiceProvider?: EInvoiceProvider | null;
  logger?: boolean;
}

/** The app version a phone or browser sends (header x-app-version), when it looks like one. */
function appVersionOf(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  const v = req.headers['x-app-version'];
  return typeof v === 'string' && /^[\w.-]{1,40}$/.test(v) ? v : null;
}

export async function buildApp({ env, database, otpSender, gstProvider, billScanner, eInvoiceProvider, logger = true }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: logger ? { redact: ['req.headers.authorization'] } : false,
    // Railway's edge is the one proxy in front: trust only the address it adds, never ones a client writes.
    trustProxy: (_address: string, hop: number) => hop < env.TRUSTED_PROXY_HOPS,
    bodyLimit: 1_000_000,
  });

  // Every route, so tests can check that none of them leaks another store's data.
  const routes: { method: string; url: string }[] = [];
  app.decorate('routeList', routes);
  app.addHook('onRoute', (r) => {
    for (const m of [r.method].flat()) if (m !== 'HEAD' && m !== 'OPTIONS') routes.push({ method: m, url: r.url });
  });

  // R14: the quotation page's Accept form posts a plain HTML form.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))));

  const db = database.db;
  const tokens = new TokenService(db, env.JWT_SECRET);
  const otp = new OtpService(db, otpSender ?? createOtpSender(env, app.log), env.JWT_SECRET, env.OTP_PROVIDER === 'console' ? env.OTP_FIXED_CODE : undefined, env.OTP_DAILY_BUDGET);
  const adminPhones = new Set(
    env.ADMIN_PHONES.split(',')
      .map((p) => normalizeIndianMobile(p.trim()))
      .filter((p): p is string => !!p),
  );
  const team = new TeamService(db, adminPhones);
  const accounts = new AccountService(db, adminPhones, (userId) => team.isTeam(userId));
  const admin = new AdminService(db);
  const catalog = new CatalogService(db);
  const syncService = new SyncService(db);

  const allowedOrigins = new Set([
    ...APP_ORIGINS,
    ...(env.NODE_ENV === 'production' ? [] : DEV_ORIGINS),
    ...env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  ]);
  // Standard protective headers (no-sniff, HSTS, frame denial…); the API serves JSON only.
  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } });
  await app.register(rateLimit, {
    // Signed-in requests count per login (many phones share one mobile-network IP); others per IP.
    // OTP has its own stricter limits.
    max: env.RATE_LIMIT_PER_MINUTE,
    // Only a genuine login counts per person (and per person, not per token, so getting a new token
    // doesn't reset it); anything else counts per real IP address.
    keyGenerator: async (req) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith('Bearer ')) {
        const claims = await tokens.verifyAccess(auth.slice(7)).catch(() => null);
        if (claims) return `u:${claims.userId}`;
      }
      return `ip:${req.ip}`;
    },
    timeWindow: '1 minute',
    // Only the API counts; the web app's files (scripts, images) do not.
    allowList: (req) => req.url === '/health' || !req.url.startsWith('/v1/'),
    errorResponseBuilder: (_req, ctx) => ({ statusCode: 429, error: 'rate_limited', message: `Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)} seconds.` }),
  });
  // gzip / brotli for replies over 1 KB: sync pages and the product list are ~5× smaller on
  // mobile data. Phones and browsers ask for it themselves (Accept-Encoding).
  await app.register(compress, { threshold: 1024, encodings: ['br', 'gzip'] });
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.has(origin)),
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: 'validation', message: err.issues[0]?.message ?? 'Invalid input' });
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).headers(err.headers).send({ ...err.extra, error: err.code, message: err.message });
    }
    // Postgres unique violation that slipped past a pre-check (race between two requests).
    if ((err as { code?: string }).code === '23505') {
      return reply.status(409).send({ error: 'conflict', message: 'This was already done. Refresh and try again.' });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.status(429).send({ error: 'rate_limited', message: (err as Error).message });
    if (status && status < 500) {
      return reply.status(status).send({ error: 'bad_request', message: (err as Error).message });
    }
    req.log.error(err);
    return reply.status(500).send({ error: 'internal', message: 'Something went wrong. Please try again.' });
  });

  const parse = <T extends ZodType>(schema: T, data: unknown) => schema.parse(data ?? {}) as ReturnType<T['parse']>;

  async function requireAuth(req: FastifyRequest) {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    const claims = await tokens.verifyAccess(header.slice(7));
    // Logout / sign-out elsewhere must take effect immediately, not when the 15-min JWT expires.
    req.auth = await tokens.requireActiveSession(claims);
  }
  const authed = { preHandler: requireAuth };
  const uid = (req: FastifyRequest) => req.auth!.userId;
  type BizParams = { businessId: string };

  /* ---------- health ---------- */
  app.get('/health', async () => {
    await db.execute(sql`select 1`);
    return { ok: true, db: database.kind };
  });

  /* ---------- auth ---------- */
  app.post('/v1/auth/otp/request', async (req) => {
    const { phone } = parse(otpRequestBody, req.body);
    try {
      return await otp.request(phone, req.ip ?? null);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      req.log.error(e, 'OTP send failed');
      throw new HttpError(502, 'sms_failed', 'Could not send the code right now. Please try again.');
    }
  });

  app.post('/v1/auth/otp/verify', async (req): Promise<VerifyOtpResponse> => {
    const { phone, code, deviceName, client } = parse(otpVerifyBody, req.body);
    await otp.verify(phone, code);
    const userId = await accounts.upsertUserByPhone(phone);
    const t = await tokens.createSession(userId, deviceName, client, appVersionOf(req));
    return { ...t, me: await accounts.getMe(userId) };
  });

  app.post('/v1/auth/refresh', async (req) => {
    const { refreshToken } = parse(refreshBody, req.body);
    return tokens.refresh(refreshToken, appVersionOf(req));
  });

  app.post('/v1/auth/logout', authed, async (req, reply) => {
    await tokens.revokeSession(req.auth!.sessionId);
    return reply.status(204).send();
  });

  /* ---------- me ---------- */
  app.get('/v1/me', authed, async (req) => accounts.getMe(uid(req)));

  app.patch('/v1/me', authed, async (req) => {
    const { name } = parse(updateMeBody, req.body);
    await accounts.updateName(uid(req), name);
    return accounts.getMe(uid(req));
  });

  /** Delete my account and every store I own (Google Play account-deletion rule). */
  app.delete('/v1/me', authed, async (req) => {
    parse(deleteMeBody, req.body ?? {});
    const r = await accounts.deleteAccount(uid(req));
    req.log.warn({ userId: uid(req), storesDeleted: r.storesDeleted }, 'account deleted by its user');
    return { deleted: true, storesDeleted: r.storesDeleted };
  });

  /* ---------- my devices ---------- */
  app.get('/v1/me/sessions', authed, async (req) => tokens.listSessions(uid(req), req.auth!.sessionId));

  app.delete<{ Params: { sessionId: string } }>('/v1/me/sessions/:sessionId', authed, async (req, reply) => {
    await tokens.revokeOwnSession(uid(req), req.params.sessionId, req.auth!.sessionId);
    return reply.status(204).send();
  });

  /* ---------- businesses ---------- */
  app.post('/v1/businesses', authed, async (req, reply) => {
    const body = parse(createBusinessBody, req.body);
    const business = await accounts.createBusiness(uid(req), body);
    return reply.status(201).send(business);
  });

  app.get<{ Params: BizParams }>('/v1/businesses/:businessId', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    return accounts.getBusiness(req.params.businessId);
  });

  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/team', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    return accounts.getTeam(req.params.businessId);
  });

  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/invites', authed, async (req, reply) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    await billing.checkStaff(req.params.businessId);
    const { phone, role } = parse(createInviteBody, req.body);
    const invite = await accounts.createInvite(req.params.businessId, uid(req), phone, role);
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'team.invited', detail: { phone, role } });
    return reply.status(201).send(invite);
  });

  app.delete<{ Params: BizParams & { inviteId: string } }>('/v1/businesses/:businessId/invites/:inviteId', authed, async (req, reply) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    await accounts.revokeInvite(req.params.businessId, req.params.inviteId);
    return reply.status(204).send();
  });

  app.delete<{ Params: BizParams & { userId: string } }>('/v1/businesses/:businessId/members/:userId', authed, async (req, reply) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    await accounts.removeMember(req.params.businessId, uid(req), req.params.userId);
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'team.removed', detail: { userId: req.params.userId } });
    return reply.status(204).send();
  });

  app.post<{ Params: BizParams & { userId: string } }>('/v1/businesses/:businessId/members/:userId/series-code', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const { code } = parse(setSeriesCodeBody, req.body);
    await accounts.setSeriesCode(req.params.businessId, req.params.userId, code);
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'team.series_code', detail: { userId: req.params.userId, code } });
    return accounts.getTeam(req.params.businessId);
  });

  app.post<{ Params: BizParams & { userId: string } }>('/v1/businesses/:businessId/members/:userId/permissions', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const permissions = parse(staffPermissionsBody, req.body);
    await accounts.setPermissions(req.params.businessId, req.params.userId, permissions);
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'team.permissions', detail: { userId: req.params.userId, ...permissions } });
    return accounts.getTeam(req.params.businessId);
  });

  for (const [action, active] of [['deactivate', false], ['activate', true]] as const) {
    app.post<{ Params: BizParams & { userId: string } }>(`/v1/businesses/:businessId/members/:userId/${action}`, authed, async (req) => {
      await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
      await accounts.setMemberActive(req.params.businessId, uid(req), req.params.userId, active);
      await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: active ? 'team.reactivated' : 'team.paused', detail: { userId: req.params.userId } });
      return accounts.getTeam(req.params.businessId);
    });
  }

  /* ---------- admin panel (ApnaGalla staff; web only) ---------- */
  async function requireAdmin(req: FastifyRequest) {
    await requireAuth(req);
    if (req.auth!.client !== 'web') throw forbidden('The admin panel works on the web only', 'admin_web_only');
    const who = await team.who(uid(req));
    if (!who) throw forbidden('Admins only', 'not_admin');
    await team.checkSession(who, req.auth!.sessionId);
    req.team = who;
  }
  const adminOnly = { preHandler: requireAdmin };
  /** R18: an admin route that needs one of these permissions (docs/ai-credits-design.md §7c). */
  const can = (...perms: Perm[]) => ({
    preHandler: async (req: FastifyRequest) => {
      await requireAdmin(req);
      if (!perms.some((p) => req.team!.perms.includes(p))) throw forbidden('Your role does not allow this', 'no_permission');
    },
  });
  const tw = (req: FastifyRequest) => req.team!;
  /** Every admin change is logged (who, what, which store, when, IP); the log is never edited. */
  const summarize = (v: unknown, depth = 0): unknown => {
    if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
    if (typeof v === 'string') return v.length > 300 ? `[${v.length} characters]` : v;
    if (Array.isArray(v)) return v.length > 20 ? `[${v.length} items]` : v.map((x) => summarize(x, depth + 1));
    if (typeof v === 'object' && depth < 3) return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 30).map(([k, x]) => [k, summarize(x, depth + 1)]));
    return '…';
  };
  app.addHook('onResponse', async (req, reply) => {
    if (!req.team || req.method === 'GET' || reply.statusCode >= 400) return;
    const url = req.routeOptions.url ?? req.url;
    if (/\/credits|\/credit-requests/.test(url)) return; // logged with their own detail
    const params = (req.params ?? {}) as Record<string, string>;
    await team
      .log(req.team, `${req.method} ${url}`, { businessId: params.businessId ?? null, detail: { params, query: summarize(req.query), body: summarize(req.body) } as Record<string, unknown>, ip: req.ip })
      .catch((e) => app.log.error(e, 'admin action log failed'));
  });

  /* ---------- app config (public): support contacts, help videos ---------- */
  app.get('/v1/app-config', async (_req, reply): Promise<AppConfigDto> => {
    void reply.header('Cache-Control', 'public, max-age=600');
    return { supportPhone: env.APNAGALLA_SUPPORT_PHONE ?? null, supportEmail: env.APNAGALLA_SUPPORT_EMAIL ?? null, helpVideos: env.APNAGALLA_HELP_VIDEOS };
  });

  /* ---------- delete my account from the web (Play Store "delete account" link) ---------- */
  /* ---------- R16 APK download for phones without the Play Store (file kept in our database) ---------- */
  const latestRelease = async () =>
    (await db.select({ id: appReleases.id, version: appReleases.version, size: appReleases.size, sha256: appReleases.sha256, notes: appReleases.notes, createdAt: appReleases.createdAt }).from(appReleases).orderBy(desc(appReleases.createdAt)).limit(1))[0] ?? null;
  app.get('/download', async (_req, reply) => reply.header('Cache-Control', 'public, max-age=120').type('text/html; charset=utf-8').send(downloadPage(await latestRelease())));
  // Under /v1 so the per-address rate limit applies; the newest file is kept in memory once read.
  let apkCache: { id: string; data: Buffer } | null = null;
  app.get('/v1/app/apnagalla.apk', { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (_req, reply) => {
    const r = await latestRelease();
    if (!r) throw new HttpError(404, 'not_found', 'No app file uploaded yet');
    if (apkCache?.id !== r.id) {
      const [row] = await db.select({ data: appReleases.data }).from(appReleases).where(eq(appReleases.id, r.id));
      apkCache = { id: r.id, data: row!.data };
    }
    const row = apkCache;
    return reply
      .header('Cache-Control', 'public, max-age=300')
      .header('ETag', `"${r.sha256}"`)
      .header('Content-Disposition', `attachment; filename="ApnaGalla-${r.version.replace(/[^0-9A-Za-z.]/g, '')}.apk"`)
      .type('application/vnd.android.package-archive')
      .send(row.data);
  });
  app.addContentTypeParser(['application/vnd.android.package-archive', 'application/octet-stream'], { parseAs: 'buffer', bodyLimit: 150_000_000 }, (_req, body, done) => done(null, body));
  app.post<{ Querystring: { version?: string; notes?: string } }>('/v1/admin/app-release', { ...can('releases'), bodyLimit: 150_000_000 }, async (req, reply) => {
    const version = String(req.query.version ?? '').trim();
    if (!/^[0-9A-Za-z.+-]{1,30}$/.test(version)) throw badRequest('bad_version', 'Give the version, e.g. 1.0.3');
    const data = req.body;
    if (!Buffer.isBuffer(data) || data.length < 1000 || data[0] !== 0x50 || data[1] !== 0x4b) throw badRequest('bad_apk', 'Send the .apk file');
    const sha256 = createHash('sha256').update(data).digest('hex');
    const notes = String(req.query.notes ?? '').slice(0, 300);
    await db.insert(appReleases).values({ version, size: data.length, sha256, data, notes });
    // Keep the newest three; older files only take space.
    const keep = await db.select({ id: appReleases.id }).from(appReleases).orderBy(desc(appReleases.createdAt)).limit(3);
    await db.delete(appReleases).where(notInArray(appReleases.id, keep.map((k) => k.id)));
    await audit(db, { businessId: null, actorUserId: uid(req), action: 'app.release', detail: { version, size: data.length } });
    return reply.status(201).send({ version, size: data.length, sha256 });
  });
  app.get('/v1/admin/app-releases', can('releases'), async () => ({
    releases: await db.select({ version: appReleases.version, size: appReleases.size, sha256: appReleases.sha256, notes: appReleases.notes, createdAt: appReleases.createdAt }).from(appReleases).orderBy(desc(appReleases.createdAt)),
  }));

  app.get('/delete-account', async (_req, reply) => reply.header('Cache-Control', 'public, max-age=300').type('text/html; charset=utf-8').send(deleteAccountPage()));
  app.post('/v1/auth/delete-account', async (req) => {
    const { phone, code } = parse(deleteAccountBody, req.body);
    await otp.verify(phone, code);
    const userId = await accounts.userIdByPhone(phone);
    if (!userId) return { deleted: true, storesDeleted: 0 };
    const r = await accounts.deleteAccount(userId);
    req.log.warn({ userId, storesDeleted: r.storesDeleted }, 'account deleted from the web page');
    return { deleted: true, storesDeleted: r.storesDeleted };
  });

  /* ---------- public privacy policy (Play Store, contacts permission) ---------- */
  app.get('/privacy', async (_req, reply) => reply.header('Cache-Control', 'public, max-age=3600').type('text/html; charset=utf-8').send(
      privacyPage({
        legalName: env.APNAGALLA_LEGAL_NAME,
        supportEmail: env.APNAGALLA_SUPPORT_EMAIL,
        address: env.APNAGALLA_ADDRESS,
        grievanceOfficer: env.APNAGALLA_GRIEVANCE_OFFICER,
      }),
    ));

  /* ---------- crash reports from the app (no outside service) ---------- */
  // Sent before or after sign-in, so no login is needed; size and rate are limited, and only text is kept.
  app.post('/v1/client-errors', { bodyLimit: 64_000, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = (req.body ?? {}) as { reports?: unknown };
    const list = Array.isArray(body.reports) ? body.reports.slice(0, 20) : [];
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined);
    for (const r of list as Record<string, unknown>[]) {
      const message = str(r?.message, 500);
      if (!message) continue;
      const biz = str(r.businessId, 40);
      await db.insert(auditLog).values({
        businessId: biz && /^[0-9a-f-]{36}$/.test(biz) ? biz : null,
        action: 'client.error',
        detail: { message, stack: str(r.stack, 4000), where: str(r.where, 200), url: str(r.url, 200), version: str(r.version, 40), client: str(r.client, 10), at: str(r.at, 40) },
      }).catch(() => undefined);
    }
    return reply.status(204).send();
  });
  app.get<{ Querystring: { before?: string } }>('/v1/admin/client-errors', can('errors'), async (req) => {
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : new Date(Date.now() + 60_000);
    const rows = await db
      .select({ at: auditLog.at, businessId: auditLog.businessId, detail: auditLog.detail })
      .from(auditLog)
      .where(and(eq(auditLog.action, 'client.error'), lt(auditLog.at, before)))
      .orderBy(desc(auditLog.at))
      .limit(200);
    return { rows: rows.map((r) => ({ at: r.at.toISOString(), businessId: r.businessId, ...(r.detail ?? {}) })) };
  });

  /* ---------- shared product list (R5) ---------- */
  const sectionOf = (s: string): CatalogSection => {
    if (!(CATALOG_SECTIONS as readonly string[]).includes(s)) throw badRequest('unknown_section', 'Unknown product list');
    return s as CatalogSection;
  };
  const sinceOf = (s: string | undefined) => Math.max(0, Number.parseInt(s ?? '0', 10) || 0);
  // Any signed-in phone or browser: the list has no shop data, only products.
  app.get<{ Params: { section: string }; Querystring: { since?: string } }>('/v1/catalog/items/:section', authed, async (req) =>
    catalog.page(sectionOf(req.params.section), sinceOf(req.query.since)),
  );
  app.get<{ Querystring: { since?: string } }>('/v1/catalog/aliases', authed, async (req) => catalog.aliasPage(sinceOf(req.query.since)));

  app.get('/v1/admin/catalog', can('catalog'), async () => ({ sections: await catalog.stats() }));
  app.get<{ Params: { section: string }; Querystring: { q?: string; all?: string } }>('/v1/admin/catalog/:section', can('catalog'), async (req) => ({
    rows: await catalog.list(sectionOf(req.params.section), req.query.q, req.query.all === '1' ? 50_000 : 200),
  }));
  app.post('/v1/admin/catalog/import', { ...can('catalog'), bodyLimit: 20_000_000 }, async (req) => {
    const body = parse(catalogImportBody, req.body);
    const result = await catalog.import(body);
    await audit(db, { businessId: null, actorUserId: uid(req), action: 'catalog.import', detail: { section: body.section, replace: body.replace, ...result } });
    return result;
  });
  app.get('/v1/admin/catalog-aliases', can('catalog'), async () => ({ rows: await catalog.allAliases() }));
  app.post('/v1/admin/catalog-aliases/import', { ...can('catalog'), bodyLimit: 5_000_000 }, async (req) => {
    const body = parse(catalogAliasImportBody, req.body);
    const result = await catalog.importAliases(body);
    await audit(db, { businessId: null, actorUserId: uid(req), action: 'catalog.aliases', detail: { replace: body.replace, ...result } });
    return result;
  });

  app.get<{ Querystring: { q?: string } }>('/v1/admin/stores', can('sellers.view'), async (req) => {
    const who = tw(req);
    let stores = await admin.listStores(req.query.q);
    if (who.roles.every((r) => r === 'sales')) {
      const own = new Set((await sellers().list(who, req.query.q)).sellers.map((s) => s.businessId));
      stores = stores.filter((s) => own.has(s.id));
    }
    if (!who.fullPhones) stores = stores.map((s) => ({ ...s, ownerPhone: maskPhone(s.ownerPhone) ?? s.ownerPhone }));
    return { stores, activeDevices: await admin.activeSessions() };
  });
  app.post('/v1/admin/stores', can('stores.create'), async (req, reply) => reply.status(201).send(await admin.createStore(uid(req), parse(adminCreateStoreBody, req.body))));
  app.post<{ Params: BizParams }>('/v1/admin/stores/:businessId/suspend', can('stores.suspend'), async (req, reply) => {
    await admin.setSuspended(uid(req), req.params.businessId, true, parse(suspendStoreBody, req.body).reason);
    return reply.status(204).send();
  });
  app.post<{ Params: BizParams }>('/v1/admin/stores/:businessId/reactivate', can('stores.suspend'), async (req, reply) => {
    await admin.setSuspended(uid(req), req.params.businessId, false);
    return reply.status(204).send();
  });
  app.get<{ Params: BizParams }>('/v1/admin/stores/:businessId/audit', can('sellers.audit'), async (req) => ({ entries: await admin.auditTrail(req.params.businessId) }));

  /** May this staff member see costs and purchases? Their own setting, else the store's. */
  /** Staff beyond the plan's staff are paused until the owner upgrades. */
  const planAllowsLogin = async (businessId: string, userId: string, role: string) => {
    if (role === 'staff' && (await billing.isStaffPaused(businessId, userId))) {
      throw new HttpError(402, 'plan_staff', 'This staff login is paused: the store’s plan has fewer staff logins. Ask the owner to upgrade in More → Plan.');
    }
  };

  const seesCost = async (businessId: string, userId: string) => {
    const p = await accounts.permissionsOf(businessId, userId);
    // The warehouse never sees cost prices or purchases.
    if (p?.access === 'warehouse') return false;
    return p?.seeCost ?? (await syncService.staffSeeCost(businessId));
  };

  /* ---------- sync ---------- */
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/sync/push', { ...authed, bodyLimit: 8_000_000 }, async (req): Promise<SyncPushResponse> => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    const { changes } = parse(syncPushBody, req.body);
    await planAllowsLogin(req.params.businessId, uid(req), role);
    // The plan never refuses a bill from a phone (it may have been made offline); billing on a
    // computer is online, so it is refused there when the plan has no web billing.
    if (req.auth!.client === 'web' && !(await billing.allows(req.params.businessId, 'web'))) {
      throw new HttpError(402, 'plan_feature', 'Billing on a computer comes with Dukan Pro. Upgrade in More → Plan, or use the phone app.');
    }
    const seriesCode = await accounts.seriesCodeOf(req.params.businessId, uid(req));
    const hideCost = role === 'staff' && !(await seesCost(req.params.businessId, uid(req)));
    const perms = role === 'staff' ? await accounts.permissionsOf(req.params.businessId, uid(req)) : null;
    const settings = await syncService.settingsData(req.params.businessId);
    const lock = { afterDays: typeof settings?.lockBillsAfterDays === 'number' ? settings.lockBillsAfterDays : null, until: typeof settings?.booksClosedUntil === 'string' ? settings.booksClosedUntil : null };
    const results = await syncService.push(
      { businessId: req.params.businessId, userId: uid(req), role, client: req.auth!.client, seriesCode, hideCost, access: perms?.access ?? 'full', cancelBills: perms?.cancelBills === true, lock },
      changes,
    );
    if (changes.some((c) => c.table === 'invoices')) billing.forget(req.params.businessId);
    // R15 X5: the store's webhooks hear about what was saved (in the background).
    const ok = new Set(results.filter((r) => r.status === 'ok').map((r) => `${r.table}:${r.id}`));
    const saved = changes.filter((c) => ok.has(`${c.table}:${c.id}`));
    // R16: stock sent to this store shows on its phones (one notice per transfer).
    const incoming = new Map<string, { from: string; lines: number }>();
    for (const c of saved) {
      const d = (c as { data?: Record<string, unknown> }).data;
      if (c.table === 'stockMoves' && d?.kind === 'transfer' && d.inTransit && typeof d.transferId === 'string' && typeof d.otherBusinessId === 'string') {
        const cur = incoming.get(d.transferId) ?? { from: d.otherBusinessId, lines: 0 };
        cur.lines++;
        incoming.set(d.transferId, cur);
      }
    }
    for (const [transferId, x] of incoming) {
      const [other] = await db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, x.from)).limit(1);
      await notices.add(req.params.businessId, 'transfer', transferId, { from: other?.name ?? '', lines: String(x.lines) }).catch(() => undefined);
    }
    if (saved.length) void openApi.notify(req.params.businessId, saved as never).catch((e) => app.log.warn(e, 'webhook failed'));
    return { results };
  });

  /* ---------- R16 phone notices without Firebase ---------- */
  // The app registers a read-only device key; Android's background job checks about every 15 minutes.
  app.post('/v1/me/devices', { ...authed, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const b = parse(z.object({ lang: z.string().max(5).default('en') }), req.body ?? {});
    return reply.status(201).send({ token: await notices.registerDevice(uid(req), b.lang) });
  });
  app.delete('/v1/devices/self', async (req) => {
    const key = String(req.headers['x-device-key'] ?? '');
    if (key) await notices.revokeDevice(key);
    return { ok: true };
  });
  app.get<{ Querystring: { since?: string } }>('/v1/notices', async (req) => {
    const key = String(req.headers['x-device-key'] ?? '');
    const since = req.query.since && !Number.isNaN(Date.parse(req.query.since)) ? new Date(req.query.since) : null;
    const list = key ? await notices.forDevice(key, since) : null;
    if (!list) throw new HttpError(401, 'bad_device', 'This phone is not signed in');
    return { notices: list, now: new Date().toISOString() };
  });

  /* ---------- R15 X5 open API: keys, read endpoints, webhooks (owner) ---------- */
  const openApi = new OpenApiService(db);
  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/api-keys', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    return { keys: await openApi.listKeys(req.params.businessId), webhooks: await openApi.listWebhooks(req.params.businessId) };
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/api-keys', { ...authed, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(apiKeyBody, req.body);
    if ((await openApi.listKeys(req.params.businessId)).length >= 10) throw badRequest('too_many_keys', 'Up to 10 keys. Remove one first.');
    const k = await openApi.createKey(req.params.businessId, b.name);
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'apikey.created', detail: { name: b.name, prefix: k.prefix } });
    return reply.status(201).send(k);
  });
  app.delete<{ Params: BizParams & { keyId: string } }>('/v1/businesses/:businessId/api-keys/:keyId', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    await openApi.revokeKey(req.params.businessId, parse(z.string().uuid(), req.params.keyId));
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'apikey.revoked', detail: { id: req.params.keyId } });
    return { ok: true };
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/webhooks', { ...authed, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(webhookBody, req.body);
    if ((await openApi.listWebhooks(req.params.businessId)).length >= 5) throw badRequest('too_many_webhooks', 'Up to 5 webhooks. Remove one first.');
    const w = await openApi.createWebhook(req.params.businessId, b.url, b.events);
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'webhook.created', detail: { url: b.url } });
    return reply.status(201).send(w);
  });
  app.delete<{ Params: BizParams & { hookId: string } }>('/v1/businesses/:businessId/webhooks/:hookId', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    await openApi.deleteWebhook(req.params.businessId, parse(z.string().uuid(), req.params.hookId));
    return { ok: true };
  });
  /** Read with a key: GET /v1/open/invoices?from=2026-12-01&to=2026-12-31&limit=100&offset=0, header Authorization: Bearer ag_… */
  app.get<{ Params: { table: string } }>('/v1/open/:table', { config: { rateLimit: { max: 600, timeWindow: '1 hour' } } }, async (req) => {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const businessId = key ? await openApi.storeOfKey(key) : null;
    if (!businessId) throw new HttpError(401, 'bad_key', 'Send a valid API key as Authorization: Bearer <key>');
    const table = parse(z.enum(['invoices', 'payments', 'items', 'customers']), req.params.table);
    const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) }), req.query);
    return { data: await openApi.records(businessId, table, q) };
  });

  app.get<{ Params: BizParams; Querystring: { since?: string; schema?: string } }>('/v1/businesses/:businessId/sync/pull', authed, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    await planAllowsLogin(req.params.businessId, uid(req), role);
    const since = Math.max(0, Number.parseInt(req.query.since ?? '0', 10) || 0);
    const schema = Number.parseInt(req.query.schema ?? '1', 10) || 1;
    const hideCost = role === 'staff' && !(await seesCost(req.params.businessId, uid(req)));
    // Bank moves, other income and loans: the owner and the accountant (read-only) login.
    const seesMoney = role === 'owner' || (await accounts.permissionsOf(req.params.businessId, uid(req)))?.access === 'readonly';
    return syncService.pull(req.params.businessId, since, undefined, { hideCost, schema, notOwner: role !== 'owner', seesMoney });
  });

  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/numbers/reserve', authed, async (req): Promise<ReserveNumbersResponse> => {
    await accounts.requireRole(uid(req), req.params.businessId);
    const body = parse(reserveNumbersBody, req.body);
    return { numbers: await syncService.reserveNumbers(req.params.businessId, body) };
  });

  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/numbers/return', authed, async (req, reply) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    await syncService.returnNumbers(req.params.businessId, parse(returnNumbersBody, req.body));
    return reply.status(204).send();
  });

  /* ---------- GSTIN lookup ---------- */
  const gst = new GstLookupService(db, gstProvider === undefined ? createGstProvider(env, (m) => app.log.warn(m)) : gstProvider, env.GST_LOOKUPS_PER_DAY);
  app.get<{ Params: BizParams & { gstin: string } }>('/v1/businesses/:businessId/gstin/:gstin', authed, async (req): Promise<{ found: boolean; info: GstinInfo | null }> => {
    await accounts.requireRole(uid(req), req.params.businessId);
    const info = await gst.lookup(req.params.businessId, req.params.gstin);
    return { found: !!info, info };
  });

  /* ---------- gift vouchers: checked live (they are paid with only online) ---------- */
  app.get<{ Params: BizParams & { code: string } }>('/v1/businesses/:businessId/vouchers/:code', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    return { voucher: await voucherState(db, req.params.businessId, req.params.code) };
  });

  /* ---------- R19 shop coupons: checked and held live while a bill is made ---------- */
  const shopCouponBody = z.object({ code: z.string().trim().min(1).max(40), invoiceId: z.string().min(1).max(80), customerId: z.string().max(80).nullish(), today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/coupons/hold', { ...authed, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    const b = parse(shopCouponBody, req.body);
    return holdCoupon(db, req.params.businessId, uid(req), b.code, { invoiceId: b.invoiceId, customerId: b.customerId ?? null, today: b.today });
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/coupons/release', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    const b = parse(shopCouponBody.pick({ code: true, invoiceId: true }), req.body);
    await releaseCoupon(db, req.params.businessId, b.code, b.invoiceId);
    return { ok: true };
  });

  /* ---------- R7 activity log (owner) ---------- */
  app.get<{ Params: BizParams; Querystring: { before?: string } }>('/v1/businesses/:businessId/activity', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : new Date(Date.now() + 60_000);
    const rows = await db
      .select({ at: auditLog.at, action: auditLog.action, detail: auditLog.detail, name: users.name, phone: users.phone })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .where(and(eq(auditLog.businessId, req.params.businessId), lt(auditLog.at, before)))
      .orderBy(desc(auditLog.at))
      .limit(100);
    return { rows: rows.map((r) => ({ at: r.at.toISOString(), action: r.action, detail: r.detail ?? {}, by: r.name || r.phone || '' })) };
  });

  /* ---------- R14 central prices across the owner's stores ---------- */
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/send-prices', { ...authed, bodyLimit: 2_000_000 }, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(centralPricesBody, req.body);
    const out: { businessId: string; updated: number; notFound: number }[] = [];
    for (const to of b.to) {
      if (to === req.params.businessId) continue;
      await accounts.requireRole(uid(req), to, ['owner']);
      out.push({ businessId: to, ...(await sendPrices(db, syncService, uid(req), to, b.items)) });
    }
    return { stores: out };
  });

  /* ---------- R13 bill and khata links ---------- */
  const links = new LinkService(db);
  const notices = new NoticeService(db, (id) => billing.status(id));
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/links', { ...authed, bodyLimit: 1_000_000 }, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    const token = await links.save(req.params.businessId, parse(linkBody, req.body));
    return { token, url: `${req.protocol}://${req.host}/p/${token}` };
  });
  app.get<{ Params: { token: string } }>('/p/:token', async (req, reply) => {
    const l = await links.open(req.params.token);
    reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8');
    if (!l) return reply.status(404).send(linkGone());
    return reply.send(renderLink(l.kind, l.data, l.updatedAt, req.params.token));
  });
  app.get('/upi', async (req, reply) => {
    const page = await upiPage((req.query ?? {}) as Record<string, unknown>);
    reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8');
    return page ? reply.send(page) : reply.status(404).send(linkGone());
  });
  app.post<{ Params: { token: string } }>('/p/:token/accept', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = (req.body ?? {}) as { name?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const ok = name ? await links.accept(req.params.token, name) : null;
    if (!ok) return reply.status(400).type('text/html; charset=utf-8').send(linkGone());
    if (ok.first) await notices.add(ok.businessId, 'quote', req.params.token, { number: ok.number, name: name.slice(0, 60) }).catch(() => undefined);
    return reply.redirect(`/p/${req.params.token}`, 303);
  });
  app.get<{ Params: BizParams & { kind: string; refId: string } }>('/v1/businesses/:businessId/links/:kind/:refId', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    return { link: await links.status(req.params.businessId, req.params.kind, req.params.refId) };
  });

  /* ---------- R9 online store ---------- */
  const store = new OnlineStoreService(db);
  app.get<{ Params: { slug: string } }>('/s/:slug', async (req, reply) => {
    const page = await store.page(req.params.slug.toLowerCase());
    reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8');
    if (!page) return reply.status(404).send(storeNotFound());
    if (!(await billing.allows(page.businessId, 'onlineStore'))) return reply.send(storeClosed(page.name));
    return reply.send(renderStorePage(page, req.params.slug.toLowerCase()));
  });
  app.post<{ Params: { slug: string } }>('/v1/store/:slug/orders', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const page = await store.page(req.params.slug.toLowerCase());
    if (page && !(await billing.allows(page.businessId, 'onlineStore'))) throw new HttpError(404, 'not_found', 'This store is not taking orders online right now');
    const order = parse(onlineOrderBody, req.body);
    const placed = await store.placeOrder(req.params.slug.toLowerCase(), order);
    if (page) await notices.add(page.businessId, 'order', placed.orderId, { amount: money(placed.total), name: order.name.slice(0, 60), items: String(order.lines.length) }).catch(() => undefined);
    return reply.status(201).send(placed);
  });
  app.get<{ Params: BizParams & { slug: string } }>('/v1/businesses/:businessId/store-slug/:slug', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    return { free: await store.slugFree(req.params.slug.toLowerCase(), req.params.businessId) };
  });

  /* ---------- bill scanning ---------- */
  const scanner = billScanner === undefined ? billScannerFromEnv(env) : billScanner;
  const eInvoice = eInvoiceProvider === undefined ? eInvoiceProviderFromEnv(env) : eInvoiceProvider;

  /* ---------- R18 AI credits: every AI call is checked first, then recorded and charged by its real cost ---------- */
  const ai = new AiCreditService(db, notices);
  async function aiCtx(req: FastifyRequest, businessId: string, role: string, feature: AiFeature): Promise<AiCtx> {
    const [s] = await db.select({ deviceName: sessions.deviceName }).from(sessions).where(eq(sessions.id, req.auth!.sessionId)).limit(1);
    return { businessId, userId: uid(req), role, feature, sessionId: req.auth!.sessionId, device: s?.deviceName ?? null, platform: req.auth!.client, appVersion: appVersionOf(req), ip: req.ip };
  }
  /** Runs one AI call: gate (status, staff limits, spike guard, consent, balance) → call → settle. Failed calls cost nothing. */
  async function runAi<T>(ctx: AiCtx, input: AiOutcome['input'], call: () => Promise<AiOut<T>>, fail: { code: string; message: string }) {
    const pass = await ai.gate(ctx);
    try {
      const r = await call();
      const s = await ai.settle(pass, { meta: r.meta, ok: true, output: r.data, input });
      return { data: r.data, ai: { charged: s.charged, balance: s.balance } };
    } catch (e) {
      if (e instanceof ScanError) {
        await ai.settle(pass, { meta: e.meta, ok: false, refused: e.refused, error: e.message }).catch(() => undefined);
        throw badRequest(fail.code, e.message);
      }
      await ai.settle(pass, { ok: false, error: (e as Error).message }).catch(() => undefined);
      app.log.error(e, 'AI call failed');
      throw new HttpError(502, fail.code, fail.message);
    }
  }
  /** The plan's daily scan cap applies only while credits are off (with credits on, credits are the limit). */
  async function scanCap(businessId: string, message: string) {
    if ((await ai.settings()).enabled) return;
    const counted = await db.execute<{ n: number }>(sql`select count(*)::int as n from audit_log where business_id = ${businessId} and action = 'bill.scanned' and at > now() - interval '1 day'`);
    if (Number(counted.rows[0]?.n ?? 0) >= (await billing.scansPerDay(businessId, env.SCAN_PER_DAY))) throw tooMany(message, 3600);
  }
  app.get('/v1/features', authed, async () => ({ scanBill: !!scanner, readOrder: !!scanner?.readOrder, readProduct: !!scanner?.readProduct, email: emailReady(env), eInvoice: !!eInvoice }));

  /* ---------- R11 read a WhatsApp order ---------- */
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/read-order', { ...authed, config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    if (!scanner?.readOrder) throw badRequest('read_off', 'Reading messages is not set up yet');
    const b = parse(z.object({ text: z.string().trim().min(2).max(4000), source: z.enum(['text', 'voice']).default('text') }), req.body);
    const read = scanner.readOrder.bind(scanner);
    const r = await runAi(await aiCtx(req, req.params.businessId, role, b.source === 'voice' ? 'voice' : 'order'), { text: b.text }, () => read(b.text), {
      code: 'read_failed',
      message: 'The message could not be read right now. Try again.',
    });
    return { ...r.data, ai: r.ai };
  });

  /** The store's own GSTIN, from its synced business profile (upper case), or null. */
  async function storeGstin(businessId: string): Promise<string | null> {
    const [p] = await db
      .select({ data: syncRecords.data })
      .from(syncRecords)
      .where(and(eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, 'profiles'), eq(syncRecords.id, businessId)))
      .limit(1);
    const g = (p?.data as { gstin?: unknown } | undefined)?.gstin;
    return typeof g === 'string' && /^\d{2}[A-Z0-9]{13}$/i.test(g.trim()) ? g.trim().toUpperCase() : null;
  }

  /* ---------- R10 e-invoice (owner) ---------- */
  const eInvoiceBody = z.object({ gstin: z.string().regex(/^\d{2}[A-Z0-9]{13}$/), payload: z.record(z.string(), z.unknown()) });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/einvoice', { ...authed, config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    if (!eInvoice) throw badRequest('einvoice_off', 'E-invoicing is not set up yet (the store’s GST provider details are needed)');
    const b = parse(eInvoiceBody, req.body);
    // Only for this store's own GSTIN (as the seller too): the server's GST provider login must never
    // act for someone else's GSTIN.
    const own = await storeGstin(req.params.businessId);
    const seller = String(((b.payload.SellerDtls ?? {}) as { Gstin?: unknown }).Gstin ?? '').toUpperCase();
    if (!own || b.gstin.toUpperCase() !== own || seller !== own) throw forbidden("E-invoices can be made only for this store's own GSTIN");
    const [today] = await db
      .select({ n: count() })
      .from(auditLog)
      .where(and(eq(auditLog.businessId, req.params.businessId), eq(auditLog.action, 'einvoice.generated'), gt(auditLog.at, new Date(Date.now() - 86_400_000))));
    if ((today?.n ?? 0) >= 500) throw tooMany('Daily e-invoice limit reached for this store. Try again tomorrow.', 3600);
    try {
      const r = await eInvoice.generate(own, b.payload);
      await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'einvoice.generated', detail: { irn: (r as { irn?: string }).irn ?? null } });
      return r;
    } catch (e) {
      throw badRequest('einvoice_failed', (e as Error).message);
    }
  });
  const eInvoiceCancelBody = z.object({ gstin: z.string().regex(/^\d{2}[A-Z0-9]{13}$/), irn: z.string().min(10).max(80), reason: z.enum(['1', '2', '3', '4']), remark: z.string().max(100).default('') });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/ewaybill', { ...authed, config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    if (!eInvoice?.ewayBill) throw badRequest('einvoice_off', 'Online e-way bills start once the store’s GST provider details are set up');
    const b = parse(z.object({ gstin: z.string().regex(/^[0-9A-Z]{15}$/), bill: z.record(z.string(), z.unknown()) }), req.body);
    if ((await storeGstin(req.params.businessId)) !== b.gstin) throw badRequest('gstin_mismatch', 'The GSTIN is not this store’s');
    try {
      const r = await eInvoice.ewayBill(b.gstin, b.bill);
      await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'ewaybill.generated', detail: { ewbNo: r.ewbNo } });
      return r;
    } catch (e) {
      throw badRequest('ewaybill_failed', (e as Error).message);
    }
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/einvoice/cancel', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    if (!eInvoice) throw badRequest('einvoice_off', 'E-invoicing is not set up yet');
    const b = parse(eInvoiceCancelBody, req.body);
    const own = await storeGstin(req.params.businessId);
    if (!own || b.gstin.toUpperCase() !== own) throw forbidden("E-invoices can be cancelled only for this store's own GSTIN");
    try {
      await eInvoice.cancel(own, b.irn, b.reason, b.remark);
      await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'einvoice.cancelled', detail: { irn: b.irn, reason: b.reason } });
      return { cancelled: true };
    } catch (e) {
      throw badRequest('einvoice_failed', (e as Error).message);
    }
  });

  /* ---------- R9 email a bill ---------- */
  const emailDocBody = z.object({
    to: z.string().trim().email().max(120),
    subject: z.string().trim().min(1).max(160),
    body: z.string().max(2000).default(''),
    fileName: z.string().regex(/^[\w .()-]{1,100}\.pdf$/),
    pdfBase64: z.string().min(10).max(7_000_000),
  });
  // Emailing a bill: only a real PDF, only in the store's own words, only to the store's own customers
  // and suppliers (the owner may send anywhere), a daily cap per store, and every send recorded.
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/email-doc', { ...authed, bodyLimit: 5_000_000, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
    const businessId = req.params.businessId;
    const role = await accounts.requireRole(uid(req), businessId);
    const b = parse(emailDocBody, req.body);
    if (!emailReady(env)) throw badRequest('email_off', 'Email is not set up on the server yet');
    const pdf = Buffer.from(b.pdfBase64, 'base64');
    if (pdf.length > 3_500_000 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('not_pdf', 'Only a PDF of a bill can be emailed');
    const to = b.to.toLowerCase();
    if (role !== 'owner') {
      const [known] = await db
        .select({ id: syncRecords.id })
        .from(syncRecords)
        .where(
          and(
            eq(syncRecords.businessId, businessId),
            inArray(syncRecords.tableName, ['customers', 'suppliers']),
            eq(syncRecords.deleted, false),
            sql`lower(${syncRecords.data}->>'email') = ${to}`,
          ),
        )
        .limit(1);
      if (!known) throw forbidden('Staff can email bills only to a customer or supplier saved with that email');
    }
    const [sentToday] = await db
      .select({ n: count() })
      .from(auditLog)
      .where(and(eq(auditLog.businessId, businessId), eq(auditLog.action, 'email.sent'), gt(auditLog.at, new Date(Date.now() - 86_400_000))));
    if ((sentToday?.n ?? 0) >= 50) throw tooMany('This store has sent 50 emails today. Try again tomorrow.', 3600);
    const [prof] = await db
      .select({ data: syncRecords.data })
      .from(syncRecords)
      .where(and(eq(syncRecords.businessId, businessId), eq(syncRecords.tableName, 'profiles'), eq(syncRecords.id, businessId)))
      .limit(1);
    const oneLine = (v: string) => v.replace(/[\r\n<>]/g, ' ').replace(/\s+/g, ' ').trim();
    const [registered] = await db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, businessId)).limit(1);
    const store = oneLine(String((prof?.data as { name?: string } | undefined)?.name || registered?.name || 'Your store')).slice(0, 80);
    let what = oneLine(b.subject);
    if (what.toLowerCase().startsWith(`${store.toLowerCase()}:`)) what = what.slice(store.length + 1).trim();
    what = what.slice(0, 80) || 'your bill';
    await sendEmail(env, to, `${store}: ${what}`, `Please find ${what} from ${store} attached.\n\nSent through ApnaGalla on behalf of ${store}.`, { fileName: b.fileName, buffer: pdf });
    await audit(db, { businessId, actorUserId: uid(req), action: 'email.sent', detail: { to, file: b.fileName } });
    return { sent: true };
  });

  /* ---------- R15 add an item from a product photo (counts against the day's scans) ---------- */
  app.post<{ Params: BizParams; Body: { image?: string; mediaType?: string } }>('/v1/businesses/:businessId/read-product', { ...authed, bodyLimit: 12_000_000 }, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    if (!scanner?.readProduct) throw badRequest('scan_off', 'Reading product photos is not set up yet');
    const mediaType = req.body?.mediaType;
    if (!req.body?.image || (mediaType !== 'image/jpeg' && mediaType !== 'image/png' && mediaType !== 'image/webp')) throw badRequest('bad_image', 'Send a JPEG, PNG or WebP photo');
    await scanCap(req.params.businessId, 'Today’s photo reads are used up. Enter the item by hand or try tomorrow.');
    const image = { mediaType: mediaType as 'image/jpeg' | 'image/png' | 'image/webp', base64: req.body.image };
    const readProduct = scanner.readProduct.bind(scanner);
    const r = await runAi(await aiCtx(req, req.params.businessId, role, 'product'), image, () => readProduct(image), {
      code: 'scan_failed',
      message: 'The photo could not be read right now. Try again, or enter the item by hand.',
    });
    await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'bill.scanned', detail: { kind: 'product', provider: scanner.name } });
    return { product: r.data, ai: r.ai };
  });

  app.post<{ Params: BizParams; Body: { image?: string; mediaType?: string; kind?: string } }>(
    '/v1/businesses/:businessId/scan-bill',
    { ...authed, bodyLimit: 12_000_000 },
    async (req): Promise<{ bill: ScannedBill; ai: { charged: number; balance: unknown } }> => {
      const role = await accounts.requireRole(uid(req), req.params.businessId);
      const scanKind = req.body?.kind === 'sale' ? 'sale' : 'purchase';
      if (scanKind === 'purchase' && role === 'staff' && !(await seesCost(req.params.businessId, uid(req)))) throw forbidden('Only the owner handles purchases in this store');
      if (!scanner) throw badRequest('scan_off', 'Bill scanning is not set up yet');
      const mediaType = req.body?.mediaType;
      if (!req.body?.image || (mediaType !== 'image/jpeg' && mediaType !== 'image/png' && mediaType !== 'image/webp')) throw badRequest('bad_image', 'Send a JPEG, PNG or WebP photo');
      await scanCap(req.params.businessId, 'Today’s bill scans are used up. Enter the bill by hand or try tomorrow.');
      const image = { mediaType: mediaType as 'image/jpeg' | 'image/png' | 'image/webp', base64: req.body.image };
      const r = await runAi(await aiCtx(req, req.params.businessId, role, scanKind === 'sale' ? 'sale_scan' : 'bill_scan'), image, () => scanner.scan(image, scanKind), {
        code: 'scan_failed',
        message: 'The bill could not be read right now. Try again, or enter it by hand.',
      });
      await audit(db, { businessId: req.params.businessId, actorUserId: uid(req), action: 'bill.scanned', detail: { lines: r.data.lines.length, provider: scanner.name, kind: scanKind } });
      return { bill: r.data, ai: r.ai };
    },
  );

  /* ---------- R18 More → AI credits ---------- */
  const aiBase = (req: FastifyRequest, businessId: string) => ({ businessId, userId: uid(req), role: '', sessionId: req.auth!.sessionId, device: null, platform: req.auth!.client, appVersion: appVersionOf(req), ip: req.ip });
  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/ai', authed, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    return ai.summary(req.params.businessId, uid(req), role);
  });
  app.get<{ Params: BizParams; Querystring: { before?: string } }>('/v1/businesses/:businessId/ai/history', authed, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : undefined;
    return ai.history(req.params.businessId, uid(req), role, { before });
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/ai/consent', authed, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    const b = parse(z.object({ keepInput: z.boolean(), version: z.number().int() }), req.body);
    if (b.version !== (await ai.consentTerms()).version) throw badRequest('ai_terms_changed', 'The AI terms have changed. Please read them again.');
    const ctx = await aiCtx(req, req.params.businessId, role, 'order');
    await ai.giveConsent(ctx, b.keepInput);
    return ai.summary(req.params.businessId, uid(req), role);
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/ai/keep-input', authed, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    const b = parse(z.object({ keepInput: z.boolean() }), req.body);
    await ai.setKeepInput(req.params.businessId, uid(req), b.keepInput, { ...aiBase(req, req.params.businessId), role });
    return ai.summary(req.params.businessId, uid(req), role);
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/ai/pause-answer', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(z.object({ itWasUs: z.boolean() }), req.body);
    await ai.answerPause(req.params.businessId, uid(req), b.itWasUs);
    return ai.summary(req.params.businessId, uid(req), 'owner');
  });
  app.put<{ Params: BizParams & { userId: string } }>('/v1/businesses/:businessId/ai/staff/:userId', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(z.object({ off: z.boolean().default(false), dailyCredits: z.number().int().min(1).max(1000).nullable().default(null) }), req.body);
    await accounts.requireRole(req.params.userId, req.params.businessId, ['staff']);
    await ai.setStaffRule(req.params.businessId, req.params.userId, b);
    return ai.summary(req.params.businessId, uid(req), 'owner');
  });
  app.get<{ Params: BizParams & { callId: string } }>('/v1/businesses/:businessId/ai/calls/:callId', authed, async (req) => {
    const role = await accounts.requireRole(uid(req), req.params.businessId);
    const c = await ai.callDetail(req.params.callId);
    const owner = await ai.ownerOf(req.params.businessId);
    if (!c || c.ownerUserId !== owner || (role !== 'owner' && c.userId !== uid(req))) throw new HttpError(404, 'not_found', 'Not found');
    const { costCentiPaise: _c, costPaise: _p, tokens: _t, ...shown } = c;
    return shown;
  });

  /* ---------- nightly Excel ---------- */
  const exportsService = new ExportService(db, env, env.JWT_SECRET, (m) => app.log.warn(m));
  const ownerOnly = async (req: FastifyRequest<{ Params: BizParams }>) => {
    if ((await accounts.requireRole(uid(req), req.params.businessId)) !== 'owner') throw forbidden('Only the owner can change this');
  };
  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/exports', authed, async (req) => {
    await ownerOnly(req);
    return exportsService.get(req.params.businessId);
  });
  app.put<{ Params: BizParams; Body: { enabled?: boolean; email?: string | null; hour?: number } }>('/v1/businesses/:businessId/exports', authed, async (req) => {
    await ownerOnly(req);
    return exportsService.update(req.params.businessId, { enabled: req.body?.enabled !== false, email: req.body?.email?.trim() || null, hour: Number(req.body?.hour ?? 21) });
  });
  app.post<{ Params: BizParams & { provider: string } }>('/v1/businesses/:businessId/exports/connect/:provider', authed, async (req) => {
    await ownerOnly(req);
    if (!CLOUD_PROVIDERS.includes(req.params.provider as CloudProvider)) throw badRequest('export', 'Unknown storage');
    return { url: await exportsService.connectUrl(req.params.businessId, uid(req), req.params.provider as CloudProvider) };
  });
  app.delete<{ Params: BizParams }>('/v1/businesses/:businessId/exports/connect', authed, async (req) => {
    await ownerOnly(req);
    return exportsService.disconnect(req.params.businessId);
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/exports/send-now', authed, async (req) => {
    await ownerOnly(req);
    await exportsService.sendNow(req.params.businessId);
    return exportsService.get(req.params.businessId);
  });
  // The cloud provider sends the owner's browser back here after they allow access.
  app.get<{ Params: { provider: string }; Querystring: { code?: string; state?: string; error?: string } }>('/v1/exports/callback/:provider', async (req, reply) => {
    const page = (title: string, text: string) =>
      reply
        .type('text/html; charset=utf-8')
        .send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:sans-serif;padding:24px;max-width:480px;margin:auto"><h2>${title}</h2><p>${text}</p></body>`);
    const provider = req.params.provider as CloudProvider;
    if (!CLOUD_PROVIDERS.includes(provider) || !req.query.code || !req.query.state) return page('Not connected', 'The sign-in was cancelled. You can close this page and try again in ApnaGalla.');
    try {
      await exportsService.finishConnect(provider, req.query.code, req.query.state);
      return page('Connected', 'ApnaGalla will save the daily Excel in an “ApnaGalla” folder. You can close this page.');
    } catch (e) {
      app.log.warn(`export connect failed: ${(e as Error).message}`);
      return page('Not connected', 'Something went wrong. Please close this page and try again in ApnaGalla.');
    }
  });
  if (env.EXPORT_SCHEDULER && env.NODE_ENV !== 'test') {
    const timer = setInterval(() => void exportsService.runDue().catch((e) => app.log.error(e, 'nightly export run failed')), 5 * 60_000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }

  /* ---------- plans and billing ---------- */
  const billing = new BillingService(db, env);
  billing.onCreditsPaid = async (tx, p) => {
    const owner = await ai.ownerOf(p.businessId, tx);
    if (!owner) throw new Error('No owner for a credit payment');
    await ai.addCredits(
      p.offlineRef
        ? { owner, credits: p.credits, kind: 'add', addType: 'paid_offline', paymentId: p.id, businessId: p.businessId, reason: `${p.invoiceNo} · ${p.offlineRef}` }
        : { owner, credits: p.credits, kind: 'purchase', paymentId: p.id, businessId: p.businessId, reason: p.invoiceNo },
      tx,
    );
  };
  /* R18: recharge AI credits (owner or co-owner, on the web only: the Android app shows no price or buy button). */
  app.get<{ Params: BizParams; Querystring: { credits?: string } }>('/v1/businesses/:businessId/ai/recharge-quote', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    if (req.auth!.client !== 'web') throw forbidden('Recharge on the ApnaGalla website', 'web_only');
    return ai.rechargeQuote(Number(req.query.credits));
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/ai/recharge', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    if (req.auth!.client !== 'web') throw forbidden('Recharge on the ApnaGalla website', 'web_only');
    const b = parse(z.object({ credits: z.number().int(), how: payHow.optional() }), req.body);
    return billing.createCreditLink(req.params.businessId, uid(req), await ai.rechargeQuote(b.credits), b.how);
  });
  await billing.seedPlans();
  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/billing/account', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    return billing.account(req.params.businessId);
  });
  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/billing', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId);
    return { status: await billing.status(req.params.businessId, new Date(), uid(req)), plans: await billing.listPlans() };
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/billing/quote', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(payPlanBody, req.body);
    return billing.quote(req.params.businessId, b.planId, b.period, b.code);
  });
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/billing/pay', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    const b = parse(payPlanBody, req.body);
    return billing.createPaymentLink(req.params.businessId, uid(req), b.planId, b.period, b.code, b.how);
  });
  // Standard Checkout's signed result: marks the plan or credits paid once the signature checks out.
  app.post<{ Params: BizParams }>('/v1/businesses/:businessId/billing/verify', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    return billing.verifyCheckout(req.params.businessId, parse(checkoutVerifyBody, req.body));
  });
  app.get<{ Params: BizParams }>('/v1/businesses/:businessId/billing/invoices', authed, async (req) => {
    await accounts.requireRole(uid(req), req.params.businessId, ['owner']);
    return { invoices: await billing.invoices(req.params.businessId) };
  });
  // Razorpay's webhook: the signature is over the raw body, so this route reads it as text.
  await app.register(async (raw) => {
    raw.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    raw.post('/v1/billing/razorpay-webhook', async (req) => ({ result: await billing.webhook(String(req.body ?? ''), req.headers['x-razorpay-signature'] as string | undefined) }));
  });
  app.get('/v1/admin/plans', can('sellers.view', 'plans.edit', 'reports'), async () => ({ plans: await billing.listPlans(true) }));
  app.put('/v1/admin/plans', can('plans.edit'), async (req) => {
    await billing.upsertPlan(parse(planBody, req.body));
    return { plans: await billing.listPlans(true) };
  });
  app.get('/v1/admin/coupons', can('coupons.edit', 'reports'), async () => ({ coupons: await billing.listCoupons() }));
  app.post('/v1/admin/coupons', can('coupons.edit'), async (req) => {
    const c = parse(couponBody, req.body);
    const who = tw(req);
    if (!who.roles.some((r) => r === 'commercial' || r === 'admin' || r === 'owner') && (!who.partnerCode || c.partner?.trim().toUpperCase() !== who.partnerCode)) {
      throw forbidden('Sales can make codes only for their own partner code', 'no_permission');
    }
    await billing.createCoupon(c);
    return { coupons: await billing.listCoupons() };
  });
  app.get('/v1/admin/billing/overview', can('reports', 'plan.set'), async () => billing.overview());
  app.get<{ Params: BizParams }>('/v1/admin/stores/:businessId/billing', can('sellers.view'), async (req) => ({ status: await billing.status(req.params.businessId) }));
  app.post<{ Params: BizParams; Body: { planId?: string; days?: number; months?: number } }>('/v1/admin/stores/:businessId/plan', can('plan.set', 'plan.trial'), async (req) => {
    const months = Number(req.body?.months ?? 0);
    if (months && ![6, 12, 36].includes(months)) throw new HttpError(400, 'bad_request', 'Months must be 6, 12 or 36');
    if (!tw(req).perms.includes('plan.set')) {
      await sellers().assertOwn(tw(req), req.params.businessId);
      const days = Number(req.body?.days ?? 0);
      if (months || days < 1 || days > 14 || req.body?.planId === 'free') throw forbidden('Sales can give trial days only: up to 14', 'no_permission');
    }
    await billing.setPlan(uid(req), req.params.businessId, String(req.body?.planId ?? ''), { days: Number(req.body?.days ?? 0), months });
    return { status: await billing.status(req.params.businessId) };
  });

  /* ---------- R18 Admin: sellers, AI credits, team, activity ---------- */
  let sellerService: AdminSellerService | null = null;
  const sellers = () => (sellerService ??= new AdminSellerService(db, ai, billing, team));
  app.get('/v1/admin/me', adminOnly, async (req) => tw(req));
  app.get<{ Querystring: { q?: string } }>('/v1/admin/sellers', can('sellers.view'), async (req) => sellers().list(tw(req), req.query.q));
  app.get('/v1/admin/sellers-totals', can('reports', 'sellers.view'), async (req) => sellers().totals(tw(req)));
  app.get<{ Params: BizParams }>('/v1/admin/sellers/:businessId', can('sellers.view'), async (req) => sellers().detail(tw(req), req.params.businessId));
  app.get<{ Params: { callId: string } }>('/v1/admin/ai/calls/:callId', can('ai.calls'), async (req) => {
    const c = await ai.callDetail(req.params.callId);
    if (!c) throw new HttpError(404, 'not_found', 'No such call');
    await sellers().assertOwn(tw(req), c.businessId);
    if (!tw(req).perms.includes('ai.inputs')) return { ...c, input: null, ip: null };
    if (c.input) await team.log(tw(req), 'ai.input_viewed', { businessId: c.businessId, ownerUserId: c.ownerUserId, detail: { callId: c.id }, ip: req.ip });
    return c;
  });
  app.post<{ Params: BizParams }>('/v1/admin/sellers/:businessId/ai-status', can('ai.pause'), async (req) => {
    const b = parse(z.object({ status: z.enum(['active', 'paused', 'off']), reason: z.string().trim().min(3).max(300) }), req.body);
    const owner = await ai.ownerOf(req.params.businessId);
    if (!owner) throw badRequest('no_owner', 'This store has no owner');
    await ai.setStatus(owner, b.status, uid(req), b.reason);
    return sellers().detail(tw(req), req.params.businessId);
  });
  app.post<{ Params: BizParams }>('/v1/admin/sellers/:businessId/staff-test', can('staff.test'), async (req) => {
    const b = parse(z.object({ staffTest: z.boolean() }), req.body);
    const owner = await ai.ownerOf(req.params.businessId);
    if (!owner) throw badRequest('no_owner', 'This store has no owner');
    await ai.setStaffTest(owner, b.staffTest);
    return sellers().detail(tw(req), req.params.businessId);
  });
  const creditAddBody = z.object({
    credits: z.number().positive().max(100_000).refine((n) => Number.isInteger(n * 2), 'Whole or half credits'),
    addType: z.enum(ADD_TYPES as [string, ...string[]]),
    reason: z.string().trim().min(5).max(500),
    paymentRef: z.string().trim().max(60).optional().nullable(),
    amountPaise: z.number().int().positive().optional().nullable(),
  });
  app.post<{ Params: BizParams }>('/v1/admin/sellers/:businessId/credits', can('credits.add'), async (req) => {
    const b = parse(creditAddBody, req.body);
    return sellers().addCredits(tw(req), req.params.businessId, b as Parameters<AdminSellerService['addCredits']>[2], req.ip);
  });
  app.get<{ Querystring: { status?: string } }>('/v1/admin/credit-requests', can('credits.approve', 'credits.add'), async (req) => ({
    requests: await sellers().requests(['waiting', 'approved', 'rejected'].includes(String(req.query.status)) ? String(req.query.status) : 'waiting'),
  }));
  app.post<{ Params: { id: string } }>('/v1/admin/credit-requests/:id', can('credits.approve'), async (req) => {
    const b = parse(z.object({ approve: z.boolean() }), req.body);
    await sellers().decide(tw(req), req.params.id, b.approve, req.ip);
    return { requests: await sellers().requests() };
  });
  app.get<{ Querystring: { actor?: string; type?: string; month?: string } }>('/v1/admin/credits-added', can('credits.add', 'reports'), async (req) => ({
    rows: await sellers().added(tw(req), { actor: req.query.actor, type: req.query.type, month: req.query.month }),
  }));

  /* AI settings: prices and the switch need ai.settings.price (Commercial); spike limits and keeping need ai.settings.ops (Operations). */
  const OPS_KEYS = ['spike', 'keepDays'];
  const aiSettingsBody = z
    .object({
      enabled: z.boolean(),
      costPerCreditPaise: z.number().int().min(10).max(10_000),
      pricePerCreditPaise: z.number().int().min(10).max(10_000),
      gstPct: z.number().min(0).max(28),
      usdToInr: z.number().min(50).max(200),
      prices: z.record(z.string().regex(/^[a-z0-9-]{2,20}$/), z.object({ input: z.number().min(0).max(1000), output: z.number().min(0).max(1000) })),
      cacheReadFactor: z.number().min(0).max(2),
      cacheWriteFactor: z.number().min(0).max(5),
      monthly: z.object({ pro: z.number().int().min(0).max(10_000), dukan: z.number().int().min(0).max(10_000) }),
      welcome: z.number().int().min(0).max(1000),
      minHalves: z.record(z.string(), z.number().int().min(0).max(100)),
      spike: z.object({ hourCredits: z.number().min(1), usualMultiple: z.number().min(1), usualMin: z.number().min(0), burstCalls: z.number().int().min(1), burstMinutes: z.number().int().min(1).max(120) }),
      keepDays: z.number().int().min(1).max(90),
      packs: z.array(z.number().int().min(1).max(100_000)).min(1).max(6),
      minPack: z.number().int().min(1),
      lowBalance: z.number().min(0).max(1000),
    })
    .partial()
    .strict();
  app.get('/v1/admin/ai/settings', can('ai.settings.price', 'ai.settings.ops'), async () => ai.settings());
  app.put('/v1/admin/ai/settings', can('ai.settings.price', 'ai.settings.ops'), async (req) => {
    const patch = parse(aiSettingsBody, req.body) as Partial<AiSettings>;
    const who = tw(req);
    for (const k of Object.keys(patch)) {
      const need: Perm = OPS_KEYS.includes(k) ? 'ai.settings.ops' : 'ai.settings.price';
      if (!who.perms.includes(need)) throw forbidden(`Your role cannot change ${k}`, 'no_permission');
    }
    return ai.saveSettings(patch, uid(req));
  });

  app.get('/v1/admin/team', can('team.manage'), async () => ({ members: await team.list(), roles: TEAM_ROLES }));
  app.post('/v1/admin/team', can('team.manage'), async (req) => {
    const b = parse(
      z.object({
        phone: z.string().trim(),
        name: z.string().trim().min(1).max(60),
        roles: z.array(z.enum(TEAM_ROLES)).max(6),
        partnerCode: z.string().trim().max(30).optional().nullable(),
        active: z.boolean().optional(),
      }),
      req.body,
    );
    const phone = normalizeIndianMobile(b.phone);
    if (!phone) throw badRequest('phone', 'Give a valid Indian mobile number');
    await team.save(tw(req), { ...b, phone });
    return { members: await team.list(), roles: TEAM_ROLES };
  });
  app.get<{ Querystring: { actor?: string; before?: string; businessId?: string } }>('/v1/admin/activity', adminOnly, async (req) => ({
    rows: await team.activity(tw(req), { actor: req.query.actor, before: req.query.before, businessId: req.query.businessId }),
  }));

  /* ---------- invites (as the invited user) ---------- */
  app.post<{ Params: { inviteId: string } }>('/v1/invites/:inviteId/accept', authed, async (req) => {
    await accounts.acceptInvite(uid(req), req.params.inviteId);
    return accounts.getMe(uid(req));
  });

  app.post<{ Params: { inviteId: string } }>('/v1/invites/:inviteId/decline', authed, async (req) => {
    await accounts.declineInvite(uid(req), req.params.inviteId);
    return accounts.getMe(uid(req));
  });

  // ApnaGalla's marketing page at the root; the web app opens at /app (and any other page).
  app.get('/', async (_req, reply) => {
    const page = homePage({
      plans: await billing.listPlans(),
      trialDays: env.TRIAL_DAYS,
      trial: { bills: TRIAL_LIMITS.billsTotal ?? 0, items: TRIAL_LIMITS.items ?? 0, customers: TRIAL_LIMITS.customers ?? 0 },
      supportPhone: env.APNAGALLA_SUPPORT_PHONE ?? null,
      ai: await ai.settings().then((s) => (s.enabled ? { monthly: s.monthly, welcome: s.welcome } : null), () => null),
    });
    return reply.header('Cache-Control', 'public, max-age=300').type('text/html; charset=utf-8').send(page);
  });

  // The web app (app/dist, built on Railway): same address as the API. Any other page
  // (/app, /admin, /items…) gets index.html; the app picks the screen.
  const webDir = env.WEB_DIR ? resolve(env.WEB_DIR) : join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'app', 'dist');
  if (existsSync(join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      index: false, // "/" is the marketing page
      setHeaders: (res, path) => res.header('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/v1/') && (req.headers.accept ?? '').includes('text/html')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.status(404).send({ error: 'not_found', message: `Route ${req.method}:${req.url} not found` });
    });
  }

  return app;
}
