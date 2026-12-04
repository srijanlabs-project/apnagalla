import type {
  AppConfigDto,
  CatalogAliasDto,
  CatalogImportResult,
  CatalogItemDto,
  CatalogPage,
  CatalogRowInput,
  CatalogSection,
  CatalogSectionStat,
  ApiErrorBody,
  AuthTokens,
  BusinessDto,
  ClientKind,
  CreateBusinessBody,
  CreateInviteBody,
  InviteDto,
  MeResponse,
  ReserveNumbersBody,
  ReturnNumbersBody,
  AdminCreateStoreBody,
  AdminStoreDto,
  AuditEntryDto,
  GstinInfo,
  ReserveNumbersResponse,
  SessionDto,
  SyncPullResponse,
  SyncPushBody,
  SyncPushResponse,
  StaffPermissions,
  TeamResponse,
  BillingStatusDto,
  PlanDto,
  PlatformInvoiceDto,
  VerifyOtpResponse,
  PayHow,
  PayStart,
} from '@invoice/shared';
import { API_URL } from '../config';
import { t } from './i18n';
import { secure } from './secureStore';
import { APP_VERSION_TAG } from './version';
import { KEYS } from './storage';
import type { AiCallDetail, AiHistory, AiSummary, AiUse } from './aiCredits';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Extra fields the server sent with the error (R18: AI balance, consent terms, pause detail). */
  readonly data: Record<string, unknown>;
  constructor(status: number, code: string, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

/** The request never reached the server (offline, DNS, server down). */
export class NetworkError extends Error {
  constructor() {
    super(t("Can't reach the server. Check your internet connection."));
  }
}

/** Receives the server's reason (e.g. "You logged in on another phone…") when known. */
type Listener = (reason?: string) => void;
let tokens: AuthTokens | null = null;
let refreshing: Promise<AuthTokens | null> | null = null;
const onSignedOut = new Set<Listener>();

export async function loadTokens(): Promise<AuthTokens | null> {
  tokens = await secure.get<AuthTokens>(KEYS.tokens);
  return tokens;
}

/** Tokens are kept in encrypted storage on the phone (see secureStore.ts). */
export async function saveTokens(t: AuthTokens | null) {
  tokens = t;
  if (t) await secure.set(KEYS.tokens, t);
  else await secure.remove(KEYS.tokens);
}

/** Called when the server rejects our refresh token (session revoked / expired). */
export function subscribeSignedOut(fn: Listener): () => void {
  onSignedOut.add(fn);
  return () => onSignedOut.delete(fn);
}

async function rawFetch(path: string, init: RequestInit & { auth?: boolean; timeoutMs?: number }): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json');
  // Lets the owner (Devices) and ApnaGalla see which app version each phone runs.
  headers.set('x-app-version', APP_VERSION_TAG);
  if (init.auth !== false && tokens) headers.set('authorization', `Bearer ${tokens.accessToken}`);
  try {
    return await fetch(`${API_URL}${path}`, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(init.timeoutMs ?? 20_000) });
  } catch {
    throw new NetworkError();
  }
}

/** One refresh at a time, even if many requests hit 401 together. */
async function refreshTokens(): Promise<AuthTokens | null> {
  if (!tokens) return null;
  refreshing ??= (async () => {
    try {
      const res = await rawFetch('/v1/auth/refresh', {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ refreshToken: tokens!.refreshToken }),
      });
      if (res.status === 401) {
        const body = (await res.json().catch(() => null)) as Partial<ApiErrorBody> | null;
        const reason = body?.error && body.error !== 'unauthorized' ? body.message : undefined;
        await saveTokens(null);
        onSignedOut.forEach((fn) => fn(reason));
        return null;
      }
      if (!res.ok) return null;
      const next = (await res.json()) as AuthTokens;
      await saveTokens(next);
      return next;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

async function request<T>(method: string, path: string, body?: unknown, opts: { auth?: boolean; timeoutMs?: number; raw?: { data: Blob; type: string } } = {}): Promise<T> {
  const init = opts.raw
    ? { method, auth: opts.auth, timeoutMs: opts.timeoutMs, body: opts.raw.data, headers: { 'content-type': opts.raw.type } }
    : { method, auth: opts.auth, timeoutMs: opts.timeoutMs, body: body === undefined ? undefined : JSON.stringify(body) };
  let res = await rawFetch(path, init);
  if (res.status === 401 && opts.auth !== false && tokens) {
    const refreshed = await refreshTokens();
    if (!refreshed) throw new ApiError(401, 'unauthorized', t('Please log in again'));
    res = await rawFetch(path, init);
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiErrorBody>;
    throw new ApiError(res.status, err.error ?? 'error', err.message ?? t('Request failed ({status})', { status: res.status }), (data ?? {}) as Record<string, unknown>);
  }
  return data as T;
}

export const api = {
  /** Any call by path (R18 admin screens keep their own list in screens/admin/adminApi.ts). */
  raw: <T>(method: string, path: string, body?: unknown) => request<T>(method, path, body),
  requestOtp: (phone: string) =>
    request<{ resendAfterSeconds: number; expiresInSeconds: number }>('POST', '/v1/auth/otp/request', { phone }, { auth: false }),
  verifyOtp: (phone: string, code: string, client: ClientKind, deviceName?: string) =>
    request<VerifyOtpResponse>('POST', '/v1/auth/otp/verify', { phone, code, deviceName, client }, { auth: false }),
  logout: () => request<void>('POST', '/v1/auth/logout'),

  me: () => request<MeResponse>('GET', '/v1/me'),
  updateMe: (name: string) => request<MeResponse>('PATCH', '/v1/me', { name }),
  appConfig: () => request<AppConfigDto>('GET', '/v1/app-config', undefined, { auth: false }),
  deleteAccount: () => request<{ deleted: true; storesDeleted: number }>('DELETE', '/v1/me', { confirm: 'DELETE' }),
  sessions: () => request<SessionDto[]>('GET', '/v1/me/sessions'),
  signOutDevice: (sessionId: string) => request<void>('DELETE', `/v1/me/sessions/${sessionId}`),

  createBusiness: (body: CreateBusinessBody) => request<BusinessDto>('POST', '/v1/businesses', body),
  getBusiness: (id: string) => request<BusinessDto>('GET', `/v1/businesses/${id}`),
  team: (id: string) => request<TeamResponse>('GET', `/v1/businesses/${id}/team`),
  invite: (id: string, body: CreateInviteBody) => request<InviteDto>('POST', `/v1/businesses/${id}/invites`, body),
  revokeInvite: (id: string, inviteId: string) => request<void>('DELETE', `/v1/businesses/${id}/invites/${inviteId}`),
  removeMember: (id: string, userId: string) => request<void>('DELETE', `/v1/businesses/${id}/members/${userId}`),
  setMemberActive: (id: string, userId: string, active: boolean) =>
    request<TeamResponse>('POST', `/v1/businesses/${id}/members/${userId}/${active ? 'activate' : 'deactivate'}`),

  syncPush: (id: string, body: SyncPushBody) => request<SyncPushResponse>('POST', `/v1/businesses/${id}/sync/push`, body),
  syncPull: (id: string, since: number, schema = 1) => request<SyncPullResponse>('GET', `/v1/businesses/${id}/sync/pull?since=${since}&schema=${schema}`),
  reserveNumbers: (id: string, body: ReserveNumbersBody, timeoutMs?: number) =>
    request<ReserveNumbersResponse>('POST', `/v1/businesses/${id}/numbers/reserve`, body, { timeoutMs }),
  returnNumbers: (id: string, body: ReturnNumbersBody) => request<void>('POST', `/v1/businesses/${id}/numbers/return`, body),
  gstinLookup: (id: string, gstin: string) => request<{ found: boolean; info: GstinInfo | null }>('GET', `/v1/businesses/${id}/gstin/${encodeURIComponent(gstin)}`, undefined, { timeoutMs: 15_000 }),
  /** R16: the Android APK for /download (admin, on the web). */
  adminAppReleases: () => request<{ releases: { version: string; size: number; sha256: string; notes: string; createdAt: string }[] }>('GET', '/v1/admin/app-releases'),
  adminUploadApk: (version: string, notes: string, file: Blob) =>
    request<{ version: string; size: number; sha256: string }>('POST', `/v1/admin/app-release?version=${encodeURIComponent(version)}&notes=${encodeURIComponent(notes)}`, undefined, { raw: { data: file, type: 'application/vnd.android.package-archive' }, timeoutMs: 300_000 }),
  adminCrashes: () =>
    request<{ rows: { at: string; businessId: string | null; message?: string; stack?: string; where?: string; url?: string; version?: string; client?: string }[] }>('GET', '/v1/admin/client-errors'),
  adminStores: (q?: string) => request<{ stores: AdminStoreDto[]; activeDevices: number }>('GET', `/v1/admin/stores${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  adminCreateStore: (body: AdminCreateStoreBody) => request<{ id: string }>('POST', '/v1/admin/stores', body),
  adminSuspend: (id: string, reason: string) => request<void>('POST', `/v1/admin/stores/${id}/suspend`, { reason }),
  adminReactivate: (id: string) => request<void>('POST', `/v1/admin/stores/${id}/reactivate`),
  adminAudit: (id: string) => request<{ entries: AuditEntryDto[] }>('GET', `/v1/admin/stores/${id}/audit`),
  /** R15 X5 open API (owner). */
  openApi: (id: string) =>
    request<{ keys: { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }[]; webhooks: { id: string; url: string; events: string[]; lastStatus: number | null; lastError: string | null; lastAt: string | null }[] }>('GET', `/v1/businesses/${id}/api-keys`),
  createApiKey: (id: string, name: string) => request<{ id: string; key: string; prefix: string }>('POST', `/v1/businesses/${id}/api-keys`, { name }),
  revokeApiKey: (id: string, keyId: string) => request<{ ok: true }>('DELETE', `/v1/businesses/${id}/api-keys/${keyId}`),
  createWebhook: (id: string, url: string, events: string[]) => request<{ id: string; secret: string }>('POST', `/v1/businesses/${id}/webhooks`, { url, events }),
  deleteWebhook: (id: string, hookId: string) => request<{ ok: true }>('DELETE', `/v1/businesses/${id}/webhooks/${hookId}`),
  sendPrices: (id: string, to: string[], items: { name: string; barcode: string | null; rate: number; mrp: number | null }[]) => request<{ stores: { businessId: string; updated: number; notFound: number }[] }>('POST', `/v1/businesses/${id}/send-prices`, { to, items }, { timeoutMs: 60_000 }),
  linkStatus: (id: string, kind: string, refId: string) => request<{ link: { acceptedAt: string | null; acceptedBy: string | null; views: number } | null }>('GET', `/v1/businesses/${id}/links/${kind}/${refId}`),
  saveLink: (id: string, body: { kind: 'bill' | 'ledger' | 'quote'; refId: string; data: unknown }) => request<{ token: string; url: string }>('POST', `/v1/businesses/${id}/links`, body),
  features: () => request<{ scanBill: boolean; readOrder?: boolean; readProduct?: boolean; email?: boolean; eInvoice?: boolean }>('GET', '/v1/features'),
  registerDevice: (lang: string) => request<{ token: string }>('POST', '/v1/me/devices', { lang }),
  readProduct: (id: string, image: string, mediaType: string) =>
    request<{ product: { name: string; brand: string; mrp: number; barcode: string; hsn: string; taxPct: number; unit: string; size: string }; ai?: AiUse }>('POST', `/v1/businesses/${id}/read-product`, { image, mediaType }, { timeoutMs: 90_000 }),
  readOrder: (id: string, text: string, source: 'text' | 'voice' = 'text') =>
    request<{ customerName: string; lines: { name: string; qty: number; unit: string }[]; ai?: AiUse }>('POST', `/v1/businesses/${id}/read-order`, { text, source }, { timeoutMs: 60_000 }),
  /* R18 AI credits */
  aiSummary: (id: string) => request<AiSummary>('GET', `/v1/businesses/${id}/ai`),
  aiHistory: (id: string, before?: string) => request<AiHistory>('GET', `/v1/businesses/${id}/ai/history${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  aiConsent: (id: string, keepInput: boolean, version: number) => request<AiSummary>('POST', `/v1/businesses/${id}/ai/consent`, { keepInput, version }),
  aiKeepInput: (id: string, keepInput: boolean) => request<AiSummary>('POST', `/v1/businesses/${id}/ai/keep-input`, { keepInput }),
  aiPauseAnswer: (id: string, itWasUs: boolean) => request<AiSummary>('POST', `/v1/businesses/${id}/ai/pause-answer`, { itWasUs }),
  aiStaffRule: (id: string, userId: string, rule: { off: boolean; dailyCredits: number | null }) => request<AiSummary>('PUT', `/v1/businesses/${id}/ai/staff/${userId}`, rule),
  aiCall: (id: string, callId: string) => request<AiCallDetail>('GET', `/v1/businesses/${id}/ai/calls/${callId}`),
  aiRechargeQuote: (id: string, credits: number) => request<{ credits: number; amount: number; gst: number; total: number; pricePerCreditPaise: number }>('GET', `/v1/businesses/${id}/ai/recharge-quote?credits=${credits}`),
  aiRecharge: (id: string, credits: number, how?: PayHow) => request<PayStart>('POST', `/v1/businesses/${id}/ai/recharge`, { credits, how }, { timeoutMs: 30_000 }),
  eInvoice: (id: string, gstin: string, payload: unknown) => request<{ irn: string; ackNo: string; ackDate: string; signedQr: string }>('POST', `/v1/businesses/${id}/einvoice`, { gstin, payload }, { timeoutMs: 40_000 }),
  ewayBill: (id: string, gstin: string, bill: unknown) => request<{ ewbNo: string; ewbDate: string; validUpto: string }>('POST', `/v1/businesses/${id}/ewaybill`, { gstin, bill }, { timeoutMs: 40_000 }),
  eInvoiceCancel: (id: string, body: { gstin: string; irn: string; reason: '1' | '2' | '3' | '4'; remark: string }) => request<{ cancelled: boolean }>('POST', `/v1/businesses/${id}/einvoice/cancel`, body, { timeoutMs: 40_000 }),
  emailDoc: (id: string, body: { to: string; subject: string; body: string; fileName: string; pdfBase64: string }) => request<{ sent: boolean }>('POST', `/v1/businesses/${id}/email-doc`, body, { timeoutMs: 40_000 }),
  couponHold: (id: string, body: { code: string; invoiceId: string; customerId?: string | null; today?: string }, timeoutMs = 3000) =>
    request<{ ok: boolean; problem?: 'not_found' | 'not_running' | 'used_up' | 'other_customer' | 'needs_customer'; customerName?: string; maxUses: number | null; uses: number }>('POST', `/v1/businesses/${id}/coupons/hold`, body, { timeoutMs }),
  couponRelease: (id: string, code: string, invoiceId: string) => request<{ ok: boolean }>('POST', `/v1/businesses/${id}/coupons/release`, { code, invoiceId }),
  voucher: (id: string, code: string) =>
    request<{ voucher: { code: string; amount: number; left: number; uses: number; singleUse: boolean; validTill: string | null } | null }>('GET', `/v1/businesses/${id}/vouchers/${encodeURIComponent(code.trim().toUpperCase())}`),
  activity: (id: string, before?: string) => request<{ rows: ActivityRow[] }>('GET', `/v1/businesses/${id}/activity${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  storeSlugFree: (id: string, slug: string) => request<{ free: boolean }>('GET', `/v1/businesses/${id}/store-slug/${encodeURIComponent(slug)}`),
  billingAccount: (id: string) =>
    request<{
      packages: { businessId: string; store: string; planId: string; planName: string; until: string; covers: number }[];
      stores: { businessId: string; name: string; planName: string; state: string; until: string | null; coveredBy: string | null; covered: boolean }[];
      storesCovered: number;
      storesUsed: number;
      uncovered: string[];
    } | null>('GET', `/v1/businesses/${id}/billing/account`),
  billing: (id: string) => request<{ status: BillingStatusDto; plans: PlanDto[] }>('GET', `/v1/businesses/${id}/billing`),
  billingQuote: (id: string, body: { planId: string; period: string; code?: string | null }) =>
    request<{ amount: number; gst: number; total: number; code: string | null; extraDays: number; note: string | null; credit?: number }>('POST', `/v1/businesses/${id}/billing/quote`, body),
  billingPay: (id: string, body: { planId: string; period: string; code?: string | null; how?: PayHow }) => request<PayStart>('POST', `/v1/businesses/${id}/billing/pay`, body, { timeoutMs: 30_000 }),
  /** Razorpay Standard Checkout: the signed result, checked on the server before the plan or credits count. */
  billingVerify: (id: string, body: { orderId: string; paymentId: string; signature: string }) => request<{ paid: true }>('POST', `/v1/businesses/${id}/billing/verify`, body, { timeoutMs: 30_000 }),
  billingInvoices: (id: string) => request<{ invoices: PlatformInvoiceDto[] }>('GET', `/v1/businesses/${id}/billing/invoices`),
  adminPlans: () => request<{ plans: PlanDto[] }>('GET', '/v1/admin/plans'),
  adminSavePlan: (p: PlanDto & { sort?: number }) => request<{ plans: PlanDto[] }>('PUT', '/v1/admin/plans', p),
  catalogItems: (section: CatalogSection, since: number) => request<CatalogPage<CatalogItemDto>>('GET', `/v1/catalog/items/${section}?since=${since}`, undefined, { timeoutMs: 60_000 }),
  catalogAliases: (since: number) => request<CatalogPage<CatalogAliasDto>>('GET', `/v1/catalog/aliases?since=${since}`, undefined, { timeoutMs: 60_000 }),
  adminCatalogStats: () => request<{ sections: CatalogSectionStat[] }>('GET', '/v1/admin/catalog'),
  adminCatalogList: (section: CatalogSection, q = '', all = false) =>
    request<{ rows: (CatalogItemDto & { notes: string | null })[] }>('GET', `/v1/admin/catalog/${section}?q=${encodeURIComponent(q)}${all ? '&all=1' : ''}`, undefined, { timeoutMs: 60_000 }),
  adminCatalogImport: (body: { section: CatalogSection; rows: CatalogRowInput[]; replace: boolean }) => request<CatalogImportResult>('POST', '/v1/admin/catalog/import', body, { timeoutMs: 120_000 }),
  adminCatalogAliases: (body: { rows: { word: string; means: string }[]; replace: boolean }) => request<CatalogImportResult>('POST', '/v1/admin/catalog-aliases/import', body, { timeoutMs: 60_000 }),
  adminCoupons: () => request<{ coupons: { code: string; kind: string; value: number; partner: string | null; used: number; maxUses: number | null; validTo: string | null }[] }>('GET', '/v1/admin/coupons'),
  adminCreateCoupon: (c: { code: string; kind: 'pct' | 'amount' | 'days'; value: number; partner?: string | null; maxUses?: number | null }) => request<unknown>('POST', '/v1/admin/coupons', c),
  adminStoreBilling: (id: string) => request<{ status: BillingStatusDto }>('GET', `/v1/admin/stores/${id}/billing`),
  adminSetStorePlan: (id: string, planId: string, when: { months?: number; days?: number }) => request<{ status: BillingStatusDto }>('POST', `/v1/admin/stores/${id}/plan`, { planId, ...when }),
  adminBillingOverview: () =>
    request<{ ending: { businessId: string; name: string; planId: string; until: string }[]; heavy: { businessId: string; name: string; bills: number }[] }>('GET', '/v1/admin/billing/overview'),
  scanBill: (id: string, image: string, mediaType: 'image/jpeg', kind: 'purchase' | 'sale' = 'purchase') =>
    request<{ bill: ScannedBillDto; ai?: AiUse }>('POST', `/v1/businesses/${id}/scan-bill`, { image, mediaType, kind }, { timeoutMs: 120_000 }),
  exportSettings: (id: string) => request<ExportSettingsDto>('GET', `/v1/businesses/${id}/exports`),
  saveExportSettings: (id: string, body: { enabled: boolean; email: string | null; hour: number }) => request<ExportSettingsDto>('PUT', `/v1/businesses/${id}/exports`, body),
  connectExport: (id: string, provider: 'google' | 'onedrive' | 'dropbox') => request<{ url: string }>('POST', `/v1/businesses/${id}/exports/connect/${provider}`),
  disconnectExport: (id: string) => request<ExportSettingsDto>('DELETE', `/v1/businesses/${id}/exports/connect`),
  sendExportNow: (id: string) => request<ExportSettingsDto>('POST', `/v1/businesses/${id}/exports/send-now`, undefined, { timeoutMs: 60_000 }),
  setSeriesCode: (id: string, userId: string, code: string) => request<TeamResponse>('POST', `/v1/businesses/${id}/members/${userId}/series-code`, { code }),
  setPermissions: (id: string, userId: string, permissions: StaffPermissions) => request<TeamResponse>('POST', `/v1/businesses/${id}/members/${userId}/permissions`, permissions),

  acceptInvite: (inviteId: string) => request<MeResponse>('POST', `/v1/invites/${inviteId}/accept`),
  declineInvite: (inviteId: string) => request<MeResponse>('POST', `/v1/invites/${inviteId}/decline`),
};

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError || e instanceof NetworkError) return e.message;
  return t('Something went wrong. Please try again.');
}

/** A supplier bill read from a photo (amounts in rupees, as printed). */
export interface ScannedBillDto {
  supplierName: string;
  supplierGstin: string;
  billNo: string;
  date: string;
  hasGst: boolean;
  igst: boolean;
  lines: { name: string; hsn: string; qty: number; unit: string; rate: number; taxPct: number; mrp: number }[];
  total: number;
}

export interface ExportSettingsDto {
  enabled: boolean;
  email: string | null;
  hour: number;
  provider: 'google' | 'onedrive' | 'dropbox' | null;
  accountLabel: string | null;
  lastSentDate: string | null;
  lastError: string | null;
  available: { email: boolean; google: boolean; onedrive: boolean; dropbox: boolean };
}

export interface ActivityRow {
  at: string;
  action: string;
  detail: Record<string, unknown>;
  by: string;
}
