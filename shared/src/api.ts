import { z } from 'zod';
import { normalizeIndianMobile } from './phone';
import { PLAN_FEATURES, type PlanFeature } from './plans';

export const ROLES = ['owner', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const OTP_LENGTH = 6;

/** Stores one person can own (plans may change this later). */
export const MAX_OWNED_STORES = 10;

/** A login on a phone (one at a time per user) or in the web app (cannot create invoices). */
export const CLIENT_KINDS = ['mobile', 'web'] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

const phoneField = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalizeIndianMobile(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid 10-digit Indian mobile number' });
      return z.NEVER;
    }
    return n;
  });

/* ---------- Auth ---------- */

export const otpRequestBody = z.object({ phone: phoneField });
export type OtpRequestBody = z.input<typeof otpRequestBody>;

export const otpVerifyBody = z.object({
  phone: phoneField,
  code: z.string().trim().regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `Enter the ${OTP_LENGTH}-digit code`),
  deviceName: z.string().trim().max(100).optional(),
  client: z.enum(CLIENT_KINDS).default('mobile'),
});
export type OtpVerifyBody = z.input<typeof otpVerifyBody>;

export const refreshBody = z.object({ refreshToken: z.string().min(20) });

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /** seconds until accessToken expires */
  expiresIn: number;
}

/* ---------- User / business ---------- */

/** Delete my account (signed in): the user types DELETE to confirm. */
export const deleteMeBody = z.object({ confirm: z.literal('DELETE', { message: 'Type DELETE to confirm' }) });
/** Delete my account from the public web page: the phone number and a fresh sign-in code. */
export const deleteAccountBody = z.object({
  phone: phoneField,
  code: otpVerifyBody.shape.code,
});
export interface DeleteAccountResponse { deleted: true; storesDeleted: number }

/** GET /v1/app-config (public): support contacts and help videos for the Help screen. */
export interface AppConfigDto {
  supportPhone: string | null;
  supportEmail: string | null;
  /** Help topic id → video link (https). */
  helpVideos: Record<string, string>;
}

export const updateMeBody = z.object({ name: z.string().trim().min(1, 'Name is required').max(80) });

export const createBusinessBody = z.object({
  name: z.string().trim().min(1, 'Business name is required').max(120),
  phone: z.string().trim().max(20).optional(),
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
});
export type CreateBusinessBody = z.input<typeof createBusinessBody>;
export type CreateBusinessInput = z.output<typeof createBusinessBody>;

export const createInviteBody = z.object({
  phone: phoneField,
  role: z.enum(['staff']).default('staff'),
});
export type CreateInviteBody = z.input<typeof createInviteBody>;

export interface UserDto {
  id: string;
  phone: string;
  name: string | null;
}

/**
 * What kind of login a team member has: full staff, the warehouse (sees bills and challans, only
 * marks them delivered with a photo) or an accountant / CA (sees everything, changes nothing).
 */
export type StaffAccess = 'full' | 'warehouse' | 'readonly';

/** What a staff member may do in a store (the owner may do everything). */
export interface StaffPermissions {
  access?: StaffAccess;
  /** Cancel a saved bill (normally only the owner). */
  cancelBills?: boolean;
  /** Purchase prices, purchases, suppliers, profit. Missing = the store's "staff can see costs" setting. */
  seeCost?: boolean;
  /** Most discount % on a bill (100 = no limit). Offers made by the owner don't count. */
  maxDiscountPct?: number;
  viewReports?: boolean;
  /** Change catalogue items (prices, details). */
  editItems?: boolean;
  /** Delete draft bills, customers and suppliers. */
  deleteRecords?: boolean;
}

export const DEFAULT_STAFF_PERMISSIONS: Required<Omit<StaffPermissions, 'seeCost'>> = { access: 'full', cancelBills: false, maxDiscountPct: 100, viewReports: true, editItems: false, deleteRecords: false };

export const staffPermissionsBody = z.object({
  access: z.enum(['full', 'warehouse', 'readonly']).optional(),
  cancelBills: z.boolean().optional(),
  seeCost: z.boolean().optional(),
  maxDiscountPct: z.number().min(0).max(100).optional(),
  viewReports: z.boolean().optional(),
  editItems: z.boolean().optional(),
  deleteRecords: z.boolean().optional(),
});

export interface MembershipDto {
  businessId: string;
  businessName: string;
  /** City/state entered at sign-up; used to pre-fill the business profile on a new device. */
  businessCity: string | null;
  businessState: string | null;
  role: Role;
  /** false = the owner paused this person's access to the store. */
  active: boolean;
  /** This person's series letter in the store ("" for the owner). */
  seriesCode: string;
  /** ApnaGalla suspended the whole store: nobody can use it until it is reactivated. */
  suspended?: boolean;
  /** Staff: what this person may do (owner: none, may do everything). */
  permissions?: StaffPermissions | null;
}

export interface InviteDto {
  id: string;
  businessId: string;
  businessName: string;
  phone: string;
  role: Role;
  invitedByName: string | null;
  createdAt: string;
}

export interface MeResponse {
  user: UserDto;
  memberships: MembershipDto[];
  /** Pending invites addressed to this user's phone number */
  invites: InviteDto[];
  /** ApnaGalla staff who may use the admin panel (web only). */
  isAdmin?: boolean;
}

/* ---------- admin panel (ApnaGalla staff) ---------- */

export interface AdminStoreDto {
  id: string;
  name: string;
  city: string | null;
  createdAt: string;
  ownerName: string | null;
  ownerPhone: string | null;
  members: number;
  bills: number;
  /** Last time any phone synced a change. */
  lastActivity: string | null;
  /** When the store's first saved bill reached the server (quick-start measure: time from sign-up). */
  firstBillAt: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
}

export const adminCreateStoreBody = z.object({
  name: z.string().trim().min(1, 'Store name is required').max(120),
  ownerPhone: phoneField,
  city: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
});
export type AdminCreateStoreBody = z.input<typeof adminCreateStoreBody>;

export const suspendStoreBody = z.object({ reason: z.string().trim().min(1, 'Give a reason').max(300) });

export interface AuditEntryDto {
  at: string;
  actorName: string | null;
  actorPhone: string | null;
  action: string;
  detail: Record<string, unknown> | null;
}

export interface BusinessDto {
  id: string;
  name: string;
  phone: string | null;
  city: string | null;
  state: string | null;
  createdAt: string;
}

export interface MemberDto {
  userId: string;
  name: string | null;
  phone: string;
  role: Role;
  joinedAt: string;
  active: boolean;
  seriesCode: string;
  permissions?: StaffPermissions | null;
}

export const setSeriesCodeBody = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z]{1,2}$/, 'Use one or two letters') });

export interface SessionDto {
  id: string;
  deviceName: string | null;
  client: ClientKind;
  createdAt: string;
  lastSeenAt: string;
  /** App version last seen from this device, e.g. "R11-0.122.6090.1". */
  appVersion?: string | null;
  /** The session making this request. */
  current: boolean;
}

export interface TeamResponse {
  members: MemberDto[];
  invites: InviteDto[];
}

export interface VerifyOtpResponse extends AuthTokens {
  me: MeResponse;
}

export interface ApiErrorBody {
  error: string;
  message: string;
}

/* ---------- plans and billing (ApnaGalla charging stores) ---------- */

export interface PlanLimits {
  /** Stores one Dukan Pro plan covers (this one and the owner's others). */
  stores?: number;
  staff?: number;
  billsPerMonth?: number;
  /** The trial: bills in all (not a month). */
  billsTotal?: number;
  items?: number;
  customers?: number;
  scansPerDay?: number;
  /** Features of PLAN_FEATURES this plan has; 'all' = every one. Missing = all (older plans). */
  features?: PlanFeature[] | 'all';
  /** PDFs and receipts carry the ApnaGalla mark. */
  watermark?: boolean;
}

export interface PlanDto {
  id: string;
  name: string;
  /** Before GST, paise. Legacy month / year prices. */
  priceMonthly: number;
  priceYearly: number;
  /** Before GST, paise, per period in months ("6", "12", "36"). */
  prices?: Partial<Record<string, number>>;
  limits: PlanLimits;
  active: boolean;
}

export interface BillingStatusDto {
  planId: string;
  planName: string;
  state: 'trial' | 'active' | 'grace' | 'expired' | 'free';
  until: string | null;
  daysLeft: number | null;
  limits: PlanLimits;
  /** Limits are applied (the client switched it on). */
  enforced: boolean;
  /** Give this to other shops: they get a discount. */
  referralCode: string;
  /** Online payment is set up. */
  canPay: boolean;
  /** Features this store has now (resolved from limits.features). */
  features?: PlanFeature[];
  /** Bills counted for the limit: the trial's in all, else this month's (IST). */
  billsUsed?: number;
  /** Server time when this was worked out (the phone never goes by an earlier clock). */
  serverTime?: string;
  /** Days of grace after a paid plan ends. */
  graceDays?: number;
  /** What applies once `until` passes (trial or grace ending): the Free plan. */
  after?: { planId: string; planName: string; limits: PlanLimits; features: PlanFeature[] } | null;
  /** Dukan Pro paid on another store of the same owner covers this one. */
  coveredBy?: string | null;
  /** This (staff) login is beyond the plan's staff and is paused. */
  staffPaused?: boolean;
  /** Pay ApnaGalla by UPI (shown with a QR) while online payment is not set up. */
  payUpi?: string | null;
  /** ApnaGalla's WhatsApp for the payment screenshot. */
  supportPhone?: string | null;
}

export interface PlatformInvoiceDto {
  id: string;
  invoiceNo: string;
  date: string;
  planId: string;
  period: string;
  amount: number;
  gst: number;
  gstPct: number;
  total: number;
  seller: { name: string; gstin: string | null; address: string; sac: string };
  buyer: { name: string; place: string; gstin?: string | null };
}

/** period: months ("6", "12", "36"); "month" / "year" are older plans. */
/** how: 'link' = a Razorpay payment link in a new tab; 'checkout' = Razorpay Standard Checkout on our page. */
export const payHow = z.enum(['link', 'checkout']);
export type PayHow = z.infer<typeof payHow>;
export const payPlanBody = z.object({
  planId: z.string().min(1),
  period: z.enum(['6', '12', '36', 'month', 'year']),
  code: z.string().trim().max(30).optional().nullable(),
  how: payHow.optional(),
});
/** What the server hands back to start a payment: a link to open, or an order for the checkout popup. */
export type PayStart = { url: string } | { checkout: { keyId: string; orderId: string; amount: number; currency: string; description: string } };
/** The three values Standard Checkout's success handler returns, checked on the server. */
export const checkoutVerifyBody = z.object({
  orderId: z.string().trim().min(1).max(60),
  paymentId: z.string().trim().min(1).max(60),
  signature: z.string().trim().regex(/^[0-9a-f]{64}$/),
});

export const planBody = z.object({
  id: z.string().trim().regex(/^[a-z0-9-]{2,20}$/),
  name: z.string().trim().min(1).max(40),
  priceMonthly: z.number().int().min(0),
  priceYearly: z.number().int().min(0),
  prices: z.partialRecord(z.enum(['6', '12', '36']), z.number().int().min(0)).optional(),
  limits: z.object({
    stores: z.number().int().min(0).optional(),
    staff: z.number().int().min(0).optional(),
    billsPerMonth: z.number().int().min(0).optional(),
    billsTotal: z.number().int().min(0).optional(),
    items: z.number().int().min(0).optional(),
    customers: z.number().int().min(0).optional(),
    scansPerDay: z.number().int().min(0).optional(),
    features: z.union([z.literal('all'), z.array(z.enum(PLAN_FEATURES))]).optional(),
    watermark: z.boolean().optional(),
  }),
  active: z.boolean(),
  sort: z.number().int().optional(),
});

export const couponBody = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9-]{3,20}$/),
  kind: z.enum(['pct', 'amount', 'days']),
  value: z.number().int().min(1),
  partner: z.string().trim().max(40).optional().nullable(),
  maxUses: z.number().int().min(1).optional().nullable(),
  validTo: z.string().optional().nullable(),
});
