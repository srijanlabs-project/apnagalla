import { z } from 'zod';

try {
  // Node >= 21.7: load server/.env when present (Railway injects real env vars instead).
  process.loadEnvFile();
} catch {
  /* no .env file — fine */
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().optional().transform((v) => (v ? v : undefined)),
  PGLITE_DIR: z.string().default('.data/pglite'),
  MIGRATIONS_DIR: z.string().default('drizzle'),
  /** Starter product lists, loaded into sections that have never had any products. */
  CATALOG_STARTER_DIR: z.string().default('catalog/starter'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  CORS_ORIGINS: z.string().default(''),
  /** Built web app to serve (default: app/dist next to the server). */
  WEB_DIR: z.string().optional().transform((v) => (v ? v : undefined)),
  OTP_PROVIDER: z.enum(['console', 'msg91']).default('console'),
  OTP_FIXED_CODE: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(z.string().regex(/^\d{6}$/).optional()),
  ALLOW_CONSOLE_OTP: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  /** Ceiling on sign-in SMS sent per day (all numbers together). */
  OTP_DAILY_BUDGET: z.coerce.number().int().positive().default(2000),
  /** How many proxies sit in front of the server (Railway: 1). Only their X-Forwarded-For entries are trusted. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  /** GSTIN lookup through the client's GST API. Unset = lookups answer "not set up". */
  GST_API_PROVIDER: z.string().optional().transform((v) => (v ? v : undefined)),
  GST_API_URL: z.string().optional().transform((v) => (v ? v : undefined)),
  GST_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  GST_API_VERSION: z.string().default('1.0'),
  GST_API_TIMEOUT_MS: z.coerce.number().int().positive().default(12000),
  /** Requests per minute per login (or per IP when not signed in), across the API. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(600),
  /** ApnaGalla admins: comma-separated mobile numbers allowed into the admin panel (web only). */
  ADMIN_PHONES: z.string().default(''),
  /** Most GSTIN lookups per store per day (each may cost money). */
  GST_LOOKUPS_PER_DAY: z.coerce.number().int().positive().default(200),
  /** Bill scanning (photo of a supplier bill → purchase draft). Unset = scanning is off. */
  ANTHROPIC_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  SCAN_MODEL: z.string().default('claude-opus-5-5'),
  SCAN_PER_DAY: z.coerce.number().int().positive().default(100),
  /** Nightly Excel. Email through Resend; cloud folders through each provider's OAuth app. */
  RESEND_API_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  // R10 e-invoice through the store's GST provider (GSP); off until EINVOICE_API_URL is set.
  EINVOICE_API_URL: z.string().optional().transform((v) => (v ? v : undefined)),
  EINVOICE_CLIENT_ID: z.string().optional().transform((v) => (v ? v : undefined)),
  EINVOICE_CLIENT_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  EINVOICE_USERNAME: z.string().optional().transform((v) => (v ? v : undefined)),
  EINVOICE_PASSWORD: z.string().optional().transform((v) => (v ? v : undefined)),
  EXPORT_EMAIL_FROM: z.string().default('ApnaGalla <reports@apnagalla.in>'),
  GOOGLE_CLIENT_ID: z.string().optional().transform((v) => (v ? v : undefined)),
  GOOGLE_CLIENT_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  MS_CLIENT_ID: z.string().optional().transform((v) => (v ? v : undefined)),
  MS_CLIENT_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  DROPBOX_APP_KEY: z.string().optional().transform((v) => (v ? v : undefined)),
  DROPBOX_APP_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  /** This server's public address (for the cloud sign-in to come back to). */
  PUBLIC_URL: z.string().default('https://invoiceserver-production.up.railway.app'),
  /** Plans: Razorpay payment links; limits only when PLANS_ENFORCED=true. */
  RAZORPAY_KEY_ID: z.string().optional().transform((v) => (v ? v : undefined)),
  RAZORPAY_KEY_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().transform((v) => (v ? v : undefined)),
  PLANS_ENFORCED: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  /** YYYY-MM-DD: limits start on this day (with PLANS_ENFORCED); stores made before it get EXISTING_SHOP_DAYS free. */
  PLANS_LAUNCH: z
    .string()
    .optional()
    .transform((v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined)),
  EXISTING_SHOP_DAYS: z.coerce.number().int().min(0).default(30),
  TRIAL_DAYS: z.coerce.number().int().min(0).default(14),
  GRACE_DAYS: z.coerce.number().int().min(0).default(7),
  REFERRAL_DISCOUNT_PCT: z.coerce.number().min(0).max(100).default(10),
  /** On the GST invoice ApnaGalla gives each paying store. */
  APNAGALLA_LEGAL_NAME: z.string().default('ApnaGalla'),
  APNAGALLA_GSTIN: z.string().optional().transform((v) => (v ? v : undefined)),
  APNAGALLA_ADDRESS: z.string().default(''),
  PLAN_SAC: z.string().default('997331'),
  /** Shops pay ApnaGalla here (UPI QR in More → Plan) until Razorpay is set up. */
  APNAGALLA_UPI_ID: z.string().optional().transform((v) => (v ? v : undefined)),
  /** ApnaGalla's WhatsApp number for payment screenshots and help. */
  APNAGALLA_SUPPORT_PHONE: z.string().optional().transform((v) => (v ? v : undefined)),
  /** Privacy policy: support email and the Grievance Officer's name (DPDP Act). */
  APNAGALLA_SUPPORT_EMAIL: z.string().optional().transform((v) => (v ? v : undefined)),
  APNAGALLA_GRIEVANCE_OFFICER: z.string().optional().transform((v) => (v ? v : undefined)),
  /** Help videos shown in the app's Help screen: JSON {"first-bill":"https://youtu.be/…", …}. */
  APNAGALLA_HELP_VIDEOS: z
    .string()
    .optional()
    .transform((v) => {
      if (!v) return {} as Record<string, string>;
      try {
        const o = JSON.parse(v) as Record<string, unknown>;
        return Object.fromEntries(Object.entries(o).filter(([, u]) => typeof u === 'string' && u.startsWith('https://'))) as Record<string, string>;
      } catch {
        return {} as Record<string, string>;
      }
    }),
  /** Run the nightly Excel job in this process (off in tests). */
  EXPORT_SCHEDULER: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
});

export type Env = z.infer<typeof schema>;

/**
 * GSTZen settings are also read under the GST_VALIDATION_* names (as set up for another project).
 * Not its URL: that project uses GSTZen's sign-in ("j") endpoint; we use the plain one with the key.
 */
const GST_ALIASES: Record<string, string> = {
  GST_API_KEY: 'GST_VALIDATION_API_KEY',
  GST_API_VERSION: 'GST_VALIDATION_API_VERSION',
  GST_API_TIMEOUT_MS: 'GST_VALIDATION_TIMEOUT_MS',
};

export function loadEnv(overrides: Record<string, string | undefined> = {}): Env {
  const raw: Record<string, string | undefined> = { ...process.env, ...overrides };
  for (const [name, alias] of Object.entries(GST_ALIASES)) if (!raw[name] && raw[alias]) raw[name] = raw[alias];
  const env = schema.parse(raw);

  if (env.NODE_ENV === 'production') {
    if (env.OTP_PROVIDER === 'console' && !env.ALLOW_CONSOLE_OTP) {
      throw new Error('OTP_PROVIDER=console is not allowed in production. Set OTP_PROVIDER=msg91 or ALLOW_CONSOLE_OTP=true (staging only).');
    }
    if (env.JWT_SECRET.startsWith('dev-only')) {
      throw new Error('Set a real JWT_SECRET in production.');
    }
  }
  // A fixed code lets anyone log in as any number, so it is only allowed in console (test) mode.
  // Production console mode already needs ALLOW_CONSOLE_OTP=true; switching to MSG91 with a fixed
  // code still set stops the server instead of silently keeping the bypass.
  if (env.OTP_FIXED_CODE && env.OTP_PROVIDER !== 'console') {
    throw new Error('OTP_FIXED_CODE is only allowed with OTP_PROVIDER=console. Remove it before using real SMS.');
  }
  if (env.OTP_PROVIDER === 'msg91' && (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID)) {
    throw new Error('OTP_PROVIDER=msg91 requires MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID.');
  }
  return env;
}
