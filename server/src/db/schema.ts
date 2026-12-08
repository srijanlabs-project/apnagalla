import { sql } from 'drizzle-orm';
import { bigint, boolean, customType, doublePrecision, index, integer, jsonb, pgEnum, pgSequence, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const roleEnum = pgEnum('role', ['owner', 'staff']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** E.164, e.g. +919876543210 */
  phone: text('phone').notNull().unique(),
  name: text('name'),
  createdAt: createdAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const otpRequests = pgTable(
  'otp_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    ip: text('ip'),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('otp_requests_phone_created_idx').on(t.phone, t.createdAt), index('otp_requests_ip_created_idx').on(t.ip, t.createdAt)],
);

/** One row per logged-in device. The refresh token is stored only as a hash. */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceName: text('device_name'),
    /** App version last seen from this device ("R11-0.122.6090.1"). */
    appVersion: text('app_version'),
    /** 'mobile' (one active per user) or 'web' (can't create invoices). */
    client: text('client', { enum: ['mobile', 'web'] }).notNull().default('mobile'),
    refreshTokenHash: text('refresh_token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    /** Why the session ended: logout | signed_in_elsewhere | signed_out_remotely | deactivated */
    revokedReason: text('revoked_reason'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const businesses = pgTable('businesses', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  phone: text('phone'),
  city: text('city'),
  state: text('state'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
  /** Suspended by ApnaGalla (admin panel): every request for the store is refused. */
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  suspendedReason: text('suspended_reason'),
});

/** Who did what, for sensitive actions (staff paused, payment voided, store suspended…). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    /** null for platform actions not tied to a store. */
    businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
  },
  (t) => [index('audit_log_business_at_idx').on(t.businessId, t.at)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roleEnum('role').notNull(),
    createdAt: createdAt(),
    /** Owner paused this person's access; their past work stays. Cleared on re-activation. */
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    /** Letter(s) of this person's own number series in the store ("" for the owner). Kept after removal. */
    seriesCode: text('series_code').notNull().default(''),
    /** Staff permissions set by the owner (see StaffPermissions). */
    permissions: jsonb('permissions').$type<Record<string, unknown>>(),
  },
  (t) => [
    index('memberships_business_idx').on(t.businessId),
    index('memberships_user_idx').on(t.userId),
    // A user can belong to many stores, but only once to each.
    uniqueIndex('memberships_one_per_business_user').on(t.businessId, t.userId).where(sql`${t.removedAt} is null`),
  ],
);

/** Every change to a synced record gets the next value; phones pull "everything after N". */
export const syncSeq = pgSequence('sync_seq');

/**
 * The store's offline data (customers, items, invoices, settings…), one row per record, stored
 * as the app's JSON. Latest edit wins by `updatedAt`. Typed tables for reporting can come later.
 */
export const syncRecords = pgTable(
  'sync_records',
  {
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    tableName: text('table_name').notNull(),
    id: text('id').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    updatedBy: uuid('updated_by'),
    deleted: boolean('deleted').notNull().default(false),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.businessId, t.tableName, t.id] }),
    index('sync_records_business_seq_idx').on(t.businessId, t.seq),
    // Finds a document by its number, so no number is used twice.
    index('sync_records_number_idx').on(t.businessId, t.tableName, sql`(${t.data}->>'number')`),
  ],
);

/** GST API answers, kept 30 days so the same GSTIN isn't paid for twice. */
export const gstinCache = pgTable('gstin_cache', {
  gstin: text('gstin').primaryKey(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One row per GST API call, for the daily limit per store. */
export const gstinLookups = pgTable(
  'gstin_lookups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    gstin: text('gstin').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('gstin_lookups_business_at_idx').on(t.businessId, t.at)],
);

/** Numbers a phone gave back unused; handed out again before new ones. */
export const returnedNumbers = pgTable(
  'returned_numbers',
  {
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    series: text('series').notNull(),
    seq: integer('seq').notNull(),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.series, t.seq] })],
);

/** Next free number per store and series ("invoice:26-27", "invoice-B:26-27", "estimate:all"). */
export const numberCounters = pgTable(
  'number_counters',
  {
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    series: text('series').notNull(),
    next: integer('next').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.series] })],
);

export const invites = pgTable(
  'invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    phone: text('phone').notNull(),
    role: roleEnum('role').notNull(),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    index('invites_phone_idx').on(t.phone),
    uniqueIndex('invites_one_open_per_phone_business')
      .on(t.businessId, t.phone)
      .where(sql`${t.acceptedAt} is null and ${t.closedAt} is null`),
  ],
);

/**
 * Nightly Excel of the day's business, per store: emailed and/or uploaded to the owner's cloud
 * folder. The cloud sign-in (refresh token) is encrypted and never leaves the server.
 */
export const storeExports = pgTable('store_exports', {
  businessId: uuid('business_id')
    .primaryKey()
    .references(() => businesses.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  email: text('email'),
  /** Hour of the day in India time (0-23) when it is sent. */
  hour: integer('hour').notNull().default(21),
  provider: text('provider'),
  /** Encrypted refresh token for the provider. */
  tokenEnc: text('token_enc'),
  accountLabel: text('account_label'),
  /** Google Drive folder made by us (drive.file can only see its own files). */
  folderId: text('folder_id'),
  /** India-time date (YYYY-MM-DD) of the last file sent. */
  lastSentDate: text('last_sent_date'),
  lastError: text('last_error'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------- plans and subscriptions (ApnaGalla charging stores) ---------- */

/** A plan the client offers. Prices before GST, in paise; limits as JSON (see PlanLimits). */
export const plans = pgTable('plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  priceMonthly: integer('price_monthly').notNull().default(0),
  priceYearly: integer('price_yearly').notNull().default(0),
  /** Before GST, paise, per period in months: { "6": …, "12": …, "36": … }. */
  prices: jsonb('prices').$type<Record<string, number>>().notNull().default({}),
  limits: jsonb('limits').$type<Record<string, unknown>>().notNull().default({}),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull().default(0),
});

export const subscriptions = pgTable('subscriptions', {
  businessId: uuid('business_id')
    .primaryKey()
    .references(() => businesses.id, { onDelete: 'cascade' }),
  planId: text('plan_id').notNull(),
  /** Trial until this time (then the plan has to be paid, or it falls back to free). */
  trialEnd: timestamp('trial_end', { withTimezone: true }),
  /** Paid until this time. */
  periodEnd: timestamp('period_end', { withTimezone: true }),
  /** Code used when signing up / paying: a coupon, another store's referral code, a partner code. */
  referredBy: text('referred_by'),
  partnerCode: text('partner_code'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const coupons = pgTable('coupons', {
  code: text('code').primaryKey(),
  /** pct: % off; amount: paise off; days: free days added. */
  kind: text('kind').notNull(),
  value: integer('value').notNull(),
  /** Distributor / partner this code belongs to (for their commission). */
  partner: text('partner'),
  maxUses: integer('max_uses'),
  used: integer('used').notNull().default(0),
  validTo: timestamp('valid_to', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** What stores paid ApnaGalla; each paid one gets a GST invoice number. */
export const platformPayments = pgTable(
  'platform_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    planId: text('plan_id').notNull(),
    period: text('period').notNull(),
    /** Before GST, after the code's discount (paise). */
    amount: integer('amount').notNull(),
    gst: integer('gst').notNull(),
    total: integer('total').notNull(),
    code: text('code'),
    linkId: text('link_id'),
    linkUrl: text('link_url'),
    status: text('status').notNull().default('created'),
    invoiceNo: text('invoice_no'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('platform_payments_business_idx').on(t.businessId), index('platform_payments_link_idx').on(t.linkId)],
);

/* ---------- shared product list (R5) ---------- */

/** Every change to the product list gets the next value; phones download "everything after N". */
export const catalogSeq = pgSequence('catalog_seq');

/** Products kept by ApnaGalla (no prices); shops pick from them when adding items. */
export const catalogItems = pgTable(
  'catalog_items',
  {
    id: text('id').primaryKey(),
    section: text('section').notNull(),
    category: text('category').notNull(),
    item: text('item').notNull(),
    brand: text('brand'),
    size: doublePrecision('size'),
    sizeUnit: text('size_unit'),
    sellUnit: text('sell_unit').notNull(),
    hsn: text('hsn'),
    gstPct: doublePrecision('gst_pct'),
    otherNames: jsonb('other_names').$type<string[]>().notNull().default([]),
    notes: text('notes'),
    deleted: boolean('deleted').notNull().default(false),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('catalog_items_section_seq').on(t.section, t.seq)],
);

/** Words people type and what they mean in the list ("ashirwad" → "Aashirvaad", "तेल" → "Oil"). */
export const catalogAliases = pgTable('catalog_aliases', {
  word: text('word').primaryKey(),
  means: text('means').notNull(),
  deleted: boolean('deleted').notNull().default(false),
  seq: bigint('seq', { mode: 'number' }).notNull(),
});

/** R13: a bill or a khata statement shared as a web link (a snapshot made by the app). */
export const sharedLinks = pgTable(
  'shared_links',
  {
    token: text('token').primaryKey(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    refId: text('ref_id').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    views: integer('views').notNull().default(0),
  },
  (t) => [uniqueIndex('shared_links_ref').on(t.businessId, t.kind, t.refId)],
);

/** R15 open API: keys a store makes for its own software (only a hash is kept). */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('api_keys_hash').on(t.keyHash)],
);

/** R15 webhooks: the store's URL is told when a bill or payment is saved. */
export const webhooks = pgTable('webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  businessId: uuid('business_id')
    .notNull()
    .references(() => businesses.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  secret: text('secret').notNull(),
  events: jsonb('events').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastStatus: integer('last_status'),
  lastError: text('last_error'),
  lastAt: timestamp('last_at', { withTimezone: true }),
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
});

/* ---------- R16 phone notices without Firebase, and the APK download ---------- */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** Things a store's phones hear about on their next background check (every ~15 minutes). */
export const notices = pgTable(
  'notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    /** 'owners' = owners only; 'all' = everyone in the store. */
    audience: text('audience').notNull().default('owners'),
    kind: text('kind').notNull(),
    /** What it is about (order id, quote link, transfer id): one notice per thing. */
    ref: text('ref').notNull(),
    /** Amount, name, number…: the text is written on each phone in its own language. */
    params: jsonb('params').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notices_business_at').on(t.businessId, t.createdAt), uniqueIndex('notices_ref').on(t.businessId, t.kind, t.ref)],
);

/** One per installed phone app: a read-only key the background check uses (no login token is kept natively). */
export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    lang: text('lang').notNull().default('en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('device_tokens_hash').on(t.tokenHash)],
);

/** Android APKs for phones without the Play Store, uploaded by an admin; the newest is served at /download. */
export const appReleases = pgTable('app_releases', {
  id: uuid('id').primaryKey().defaultRandom(),
  version: text('version').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  data: bytea('data').notNull(),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------- R18 AI credits, the ApnaGalla team and its activity log ---------- */

/**
 * One AI wallet per owner account (shared by all the owner's stores). Credits are kept in halves
 * (1 credit = 2). Pools, used in this order: free (this month's plan credits, they expire at month
 * end), bonus (given by ApnaGalla or the one-time welcome, never expire), paid (bought, never expire).
 */
export const aiWallets = pgTable('ai_wallets', {
  ownerUserId: uuid('owner_user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  freeMonth: text('free_month').notNull().default(''),
  freeHalves: integer('free_halves').notNull().default(0),
  freeGrantedHalves: integer('free_granted_halves').notNull().default(0),
  bonusHalves: integer('bonus_halves').notNull().default(0),
  paidHalves: integer('paid_halves').notNull().default(0),
  welcomeGiven: boolean('welcome_given').notNull().default(false),
  /** active | paused (unusual use, until an owner confirms) | off (by ApnaGalla). */
  status: text('status').notNull().default('active'),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  pausedDetail: jsonb('paused_detail').$type<Record<string, unknown>>(),
  /** Rules an owner confirmed today: { date, rules }. */
  spikeOk: jsonb('spike_ok').$type<{ date: string; rules: string[] }>(),
  /** The owner's limits for staff logins, by user id. */
  staffRules: jsonb('staff_rules').$type<Record<string, { off?: boolean; dailyCredits?: number }>>().notNull().default({}),
  /** ApnaGalla's own test account: AI is free and left out of revenue. */
  staffTest: boolean('staff_test').notNull().default(false),
  lowNoticeAt: timestamp('low_notice_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Every movement of credits (halves, signed). */
export const aiLedger = pgTable(
  'ai_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: uuid('owner_user_id').notNull(),
    businessId: uuid('business_id'),
    /** grant | expire | welcome | purchase | add | use */
    kind: text('kind').notNull(),
    pool: text('pool').notNull(),
    halves: integer('halves').notNull(),
    callId: uuid('call_id'),
    paymentId: uuid('payment_id'),
    actorUserId: uuid('actor_user_id'),
    /** For kind add: fault_fix | goodwill | promotion | support_testing | paid_offline. */
    addType: text('add_type'),
    reason: text('reason'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_ledger_owner_at').on(t.ownerUserId, t.at)],
);

/** One row per AI call, kept as proof: who, which phone, what it cost, what it produced. */
export const aiCalls = pgTable(
  'ai_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: uuid('owner_user_id').notNull(),
    businessId: uuid('business_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    /** bill_scan | sale_scan | product | order | voice */
    feature: text('feature').notNull(),
    model: text('model'),
    tokens: jsonb('tokens').$type<Record<string, number>>(),
    /** Cost in 1/100 paise, so small calls are not rounded away. */
    costCentiPaise: integer('cost_centi_paise').notNull().default(0),
    halves: integer('halves').notNull().default(0),
    /** charged | free (credits off, test account) | failed | refused */
    result: text('result').notNull(),
    requestId: text('request_id'),
    sessionId: uuid('session_id'),
    device: text('device'),
    platform: text('platform'),
    appVersion: text('app_version'),
    ip: text('ip'),
    error: text('error'),
    output: jsonb('output'),
    inputKept: boolean('input_kept').notNull().default(false),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_calls_owner_at').on(t.ownerUserId, t.at), index('ai_calls_business_at').on(t.businessId, t.at)],
);

/** What was sent to AI (photo or text), kept for 30 days when the person agreed. */
export const aiInputs = pgTable('ai_inputs', {
  callId: uuid('call_id').primaryKey(),
  mediaType: text('media_type'),
  data: bytea('data'),
  text: text('text'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** Each login's acceptance of the AI terms (per owner account), with the 30-day keeping choice. */
export const aiConsents = pgTable(
  'ai_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerUserId: uuid('owner_user_id').notNull(),
    userId: uuid('user_id').notNull(),
    version: integer('version').notNull(),
    pricePaise: integer('price_paise').notNull(),
    keepInput: boolean('keep_input').notNull(),
    device: text('device'),
    ip: text('ip'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ai_consents_owner_user').on(t.ownerUserId, t.userId, t.at)],
);

/** Credits a team member asked to add above their limit, waiting for approval. */
export const aiCreditRequests = pgTable('ai_credit_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerUserId: uuid('owner_user_id').notNull(),
  credits: integer('credits').notNull(),
  addType: text('add_type').notNull(),
  reason: text('reason').notNull(),
  paymentRef: text('payment_ref'),
  amountPaise: integer('amount_paise'),
  requestedBy: uuid('requested_by').notNull(),
  /** waiting | approved | rejected */
  status: text('status').notNull().default('waiting'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

/** Platform settings edited in Admin (key ai: AI credit settings). */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** ApnaGalla's team (besides the Owners in ADMIN_PHONES): signs in with OTP, web only. */
export const teamMembers = pgTable('team_members', {
  phone: text('phone').primaryKey(),
  name: text('name').notNull(),
  /** admin | support | commercial | sales | operations | viewer */
  roles: jsonb('roles').$type<string[]>().notNull().default([]),
  /** Sales: their partner code (their own sellers). */
  partnerCode: text('partner_code'),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
});

/** Everything the team does in Admin; never edited or deleted. */
export const adminActions = pgTable(
  'admin_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorUserId: uuid('actor_user_id').notNull(),
    actorPhone: text('actor_phone').notNull(),
    action: text('action').notNull(),
    businessId: uuid('business_id'),
    ownerUserId: uuid('owner_user_id'),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    ip: text('ip'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('admin_actions_at').on(t.at), index('admin_actions_actor').on(t.actorUserId, t.at)],
);

/**
 * R19: a shop coupon held for a bill being made (about 10 minutes), so two counters can't use a
 * one-time coupon at once. A saved bill with the coupon counts as its use; a cancelled bill frees it.
 */
export const couponHolds = pgTable(
  'coupon_holds',
  {
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    invoiceId: text('invoice_id').notNull(),
    userId: uuid('user_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.businessId, t.code, t.invoiceId] })],
);
