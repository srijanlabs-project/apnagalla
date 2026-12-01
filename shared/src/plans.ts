/**
 * ApnaGalla plans: what each plan allows. The server works out a store's plan; the phone keeps a
 * copy and checks it before saving (it never loses a bill made offline: the server only counts).
 */

/** Features some plans leave out. Everything not listed here is on every plan. */
export const PLAN_FEATURES = [
  'orders', // sales orders, challans, proforma
  'jobs', // jobs and repairs
  'onlineStore',
  'web', // billing on a computer (Dukan: view only)
  'godowns', // godowns and stock transfer
  'customerPrices', // a customer's own prices (wholesale)
  'loyalty', // loyalty points, gift vouchers, offers
  'visits', // field visits
  'books', // books, loans, cheques, assets, balance sheet
  'proReports', // GSTR-2B match, Tally export, custom reports
  'trades', // jewellery, pharmacy, rentals
  'team', // bill lock, staff attendance and salary, activity log
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

/** Periods a paid plan is sold for, in months. */
export const PLAN_MONTHS = [6, 12, 36] as const;
export type PlanMonths = (typeof PLAN_MONTHS)[number];

/** Features of the Dukan plan; Dukan Pro has all; Free has none of these. */
export const DUKAN_FEATURES: PlanFeature[] = ['orders', 'jobs', 'onlineStore'];

/** Bills a paid plan may make in a year before the admin page flags it (billing is never stopped). */
export const FAIR_USE_BILLS_A_YEAR = 25_000;

export const FEATURE_LABEL: Record<PlanFeature, string> = {
  orders: 'Sales orders, challans and proforma',
  jobs: 'Jobs and repairs',
  onlineStore: 'Online store',
  web: 'Billing on a computer',
  godowns: 'Godowns and stock transfer',
  customerPrices: 'Customer-specific prices',
  loyalty: 'Loyalty points, gift vouchers and offers',
  visits: 'Field visits',
  books: 'Books, loans, cheques and assets',
  proReports: 'GSTR-2B match, Tally export and custom reports',
  trades: 'Jewellery, pharmacy and rentals',
  team: 'Bill lock, staff attendance and salary, activity log',
};

/** Sample shop records carry this and never count toward a limit. */
export const isSample = (r: object | null | undefined) => (r as { sample?: unknown } | null | undefined)?.sample === true;

/** GST-exclusive price, GST and total (paise). */
export function withGst(amount: number, gstPct = 18): { amount: number; gst: number; total: number } {
  const gst = Math.round((amount * gstPct) / 100);
  return { amount, gst, total: amount + gst };
}
