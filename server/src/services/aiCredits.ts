import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { aiCalls, aiConsents, aiInputs, aiLedger, aiWallets, businesses, memberships, platformSettings, subscriptions, users } from '../db/schema';
import { HttpError } from '../errors';
import type { AiMeta } from '../scan/billScanner';
import type { NoticeService } from './notices';

/**
 * R18 AI credits (docs/ai-credits-design.md). Credits belong to the owner's account and are shared by
 * all their stores. They are kept in halves (1 credit = 2 halves; the smallest charge is ½ credit).
 * Each call is charged by what it really cost Anthropic: ₹2 of cost = 1 credit.
 */
export type AiFeature = 'bill_scan' | 'sale_scan' | 'product' | 'order' | 'voice';
export const AI_FEATURES: AiFeature[] = ['bill_scan', 'sale_scan', 'product', 'order', 'voice'];
export type SpikeRule = 'hour' | 'usual' | 'burst';

export interface AiSettings {
  /** Off = shadow mode: calls are recorded with what they would have cost, nothing is charged. */
  enabled: boolean;
  costPerCreditPaise: number;
  pricePerCreditPaise: number;
  gstPct: number;
  usdToInr: number;
  /** US $ per million tokens, by model family (matched in the model id). */
  prices: Record<string, { input: number; output: number }>;
  cacheReadFactor: number;
  cacheWriteFactor: number;
  monthly: { pro: number; dukan: number };
  welcome: number;
  /** Least balance (halves) needed before a call. */
  minHalves: Record<AiFeature, number>;
  spike: { hourCredits: number; usualMultiple: number; usualMin: number; burstCalls: number; burstMinutes: number };
  keepDays: number;
  packs: number[];
  minPack: number;
  consentVersion: number;
  lowBalance: number;
}

export const AI_DEFAULTS: AiSettings = {
  enabled: false,
  costPerCreditPaise: 200,
  pricePerCreditPaise: 400,
  gstPct: 18,
  usdToInr: 88,
  prices: { opus: { input: 4, output: 20 }, sonnet: { input: 2, output: 10 }, haiku: { input: 0.1, output: 0.5 } },
  cacheReadFactor: 0.1,
  cacheWriteFactor: 1.25,
  monthly: { pro: 50, dukan: 10 },
  welcome: 5,
  minHalves: { bill_scan: 4, sale_scan: 4, product: 2, order: 2, voice: 2 },
  spike: { hourCredits: 30, usualMultiple: 3, usualMin: 20, burstCalls: 10, burstMinutes: 5 },
  keepDays: 30,
  packs: [25, 50, 125],
  minPack: 25,
  consentVersion: 1,
  lowBalance: 10,
};

const IST = 330 * 60_000;
const DAY = 86_400_000;
const istDate = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const istMonth = (d: Date) => istDate(d).slice(0, 7);
/** Start of today in India, as a UTC instant. */
const istDayStart = (d: Date) => new Date(Date.parse(`${istDate(d)}T00:00:00Z`) - IST);

/** Cost of a call in 1/100 paise, from its token usage. */
export function costCentiPaise(meta: AiMeta | undefined, s: AiSettings): number {
  if (!meta) return 0;
  let usd = 0;
  for (const u of meta.usage) {
    const fam = Object.keys(s.prices).find((k) => u.model.toLowerCase().includes(k));
    const p = fam ? s.prices[fam]! : (s.prices.sonnet ?? { input: 2, output: 10 });
    usd += (u.input * p.input + u.output * p.output + u.cacheRead * p.input * s.cacheReadFactor + u.cacheWrite * p.input * s.cacheWriteFactor) / 1e6;
  }
  return Math.round(usd * s.usdToInr * 100 * 100);
}

/** Halves to charge for a cost: ₹2 = 2 halves, rounded up, at least ½ credit for a call that cost anything. */
export const halvesFor = (centiPaise: number, s: AiSettings) => (centiPaise <= 0 ? 0 : Math.max(1, Math.ceil(centiPaise / ((s.costPerCreditPaise * 100) / 2))));

export interface AiCtx {
  businessId: string;
  userId: string;
  role: string;
  feature: AiFeature;
  sessionId?: string | null;
  device?: string | null;
  platform?: string | null;
  appVersion?: string | null;
  ip?: string | null;
}

export interface AiPass {
  ctx: AiCtx;
  owner: string;
  settings: AiSettings;
  /** Charged for real (credits on, not a test account). */
  charge: boolean;
  consented: boolean;
  keepInput: boolean;
}

export interface AiOutcome {
  meta?: AiMeta;
  ok: boolean;
  refused?: boolean;
  error?: string;
  output?: unknown;
  input?: { mediaType?: string; base64?: string; text?: string };
}

type Wallet = typeof aiWallets.$inferSelect;
export interface Balance {
  free: number;
  bonus: number;
  paid: number;
  total: number;
  freeMonth: string;
}
const credits = (halves: number) => halves / 2;

/** Shared by every instance in the process, so a save takes effect at once everywhere. */
let cached: { at: number; value: AiSettings } | null = null;

export class AiCreditService {
  private lastSweep = 0;

  constructor(
    private readonly db: DB,
    private readonly notices?: NoticeService,
  ) {}

  /* ---------- settings ---------- */

  async settings(): Promise<AiSettings> {
    if (cached && Date.now() - cached.at < 30_000) return cached.value;
    const [row] = await this.db.select().from(platformSettings).where(eq(platformSettings.key, 'ai')).limit(1);
    const v = (row?.value ?? {}) as Partial<AiSettings>;
    const value: AiSettings = {
      ...AI_DEFAULTS,
      ...v,
      prices: { ...AI_DEFAULTS.prices, ...v.prices },
      monthly: { ...AI_DEFAULTS.monthly, ...v.monthly },
      minHalves: { ...AI_DEFAULTS.minHalves, ...v.minHalves },
      spike: { ...AI_DEFAULTS.spike, ...v.spike },
    };
    cached = { at: Date.now(), value };
    return value;
  }

  /** Saves settings. A change of price or plan credits asks every login for consent again. */
  async saveSettings(patch: Partial<AiSettings>, by: string): Promise<AiSettings> {
    const cur = await this.settings();
    const next: AiSettings = { ...cur, ...patch, spike: { ...cur.spike, ...patch.spike }, monthly: { ...cur.monthly, ...patch.monthly }, minHalves: { ...cur.minHalves, ...patch.minHalves }, prices: { ...cur.prices, ...patch.prices } };
    const termsChanged = next.pricePerCreditPaise !== cur.pricePerCreditPaise || next.monthly.pro !== cur.monthly.pro || next.monthly.dukan !== cur.monthly.dukan;
    if (termsChanged && (patch.consentVersion ?? cur.consentVersion) === cur.consentVersion) next.consentVersion = cur.consentVersion + 1;
    await this.db
      .insert(platformSettings)
      .values({ key: 'ai', value: next as unknown as Record<string, unknown>, updatedBy: by })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value: next as unknown as Record<string, unknown>, updatedBy: by, updatedAt: new Date() } });
    cached = null;
    return next;
  }

  /* ---------- whose wallet ---------- */

  /** The store's account owner: its earliest active owner (a store moved away leaves the old owner). */
  async ownerOf(businessId: string, db: DB = this.db): Promise<string | null> {
    const [m] = await db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.businessId, businessId), eq(memberships.role, 'owner'), isNull(memberships.removedAt)))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    return m?.userId ?? null;
  }

  async storesOf(owner: string) {
    return this.db
      .select({ id: businesses.id, name: businesses.name })
      .from(memberships)
      .innerJoin(businesses, eq(businesses.id, memberships.businessId))
      .where(and(eq(memberships.userId, owner), eq(memberships.role, 'owner'), isNull(memberships.removedAt)))
      .orderBy(asc(businesses.createdAt));
  }

  /** Monthly plan credits (halves) the account earns now: each paid Dukan Pro package 50, each Dukan 10. */
  async entitledHalves(owner: string, now = new Date()): Promise<number> {
    const s = await this.settings();
    const stores = await this.storesOf(owner);
    if (!stores.length) return 0;
    const subs = await this.db
      .select({ planId: subscriptions.planId, periodEnd: subscriptions.periodEnd })
      .from(subscriptions)
      .where(inArray(subscriptions.businessId, stores.map((x) => x.id)));
    let n = 0;
    for (const x of subs) {
      if (!x.periodEnd || x.periodEnd <= now) continue;
      if (x.planId === 'pro') n += s.monthly.pro;
      else if (x.planId === 'dukan') n += s.monthly.dukan;
    }
    return n * 2;
  }

  /**
   * The owner's wallet, made on first look (with the one-time welcome credits), with this month's
   * plan credits granted and last month's expired. An upgrade or another package mid-month adds the
   * difference at once; a plan ending mid-month leaves this month's credits until month end.
   */
  async wallet(owner: string, now = new Date()): Promise<Wallet> {
    const s = await this.settings();
    await this.db.insert(aiWallets).values({ ownerUserId: owner }).onConflictDoNothing();
    const month = istMonth(now);
    const entitled = await this.entitledHalves(owner, now);
    return this.db.transaction(async (tx) => {
      const [w] = await tx.select().from(aiWallets).where(eq(aiWallets.ownerUserId, owner)).for('update').limit(1);
      let { freeHalves, freeGrantedHalves, bonusHalves, welcomeGiven } = w!;
      const rows: (typeof aiLedger.$inferInsert)[] = [];
      if (w!.freeMonth !== month) {
        if (freeHalves > 0) rows.push({ ownerUserId: owner, kind: 'expire', pool: 'free', halves: -freeHalves, reason: w!.freeMonth });
        freeHalves = 0;
        freeGrantedHalves = 0;
      }
      if (entitled > freeGrantedHalves) {
        rows.push({ ownerUserId: owner, kind: 'grant', pool: 'free', halves: entitled - freeGrantedHalves, reason: month });
        freeHalves += entitled - freeGrantedHalves;
        freeGrantedHalves = entitled;
      }
      if (!welcomeGiven) {
        welcomeGiven = true;
        if (s.welcome > 0) {
          bonusHalves += s.welcome * 2;
          rows.push({ ownerUserId: owner, kind: 'welcome', pool: 'bonus', halves: s.welcome * 2 });
        }
      }
      if (!rows.length && w!.freeMonth === month) return w!;
      if (rows.length) await tx.insert(aiLedger).values(rows);
      const [u] = await tx
        .update(aiWallets)
        .set({ freeMonth: month, freeHalves, freeGrantedHalves, bonusHalves, welcomeGiven, updatedAt: now })
        .where(eq(aiWallets.ownerUserId, owner))
        .returning();
      return u!;
    });
  }

  balanceOf(w: Wallet): Balance {
    return { free: credits(w.freeHalves), bonus: credits(w.bonusHalves), paid: credits(w.paidHalves), total: credits(w.freeHalves + w.bonusHalves + w.paidHalves), freeMonth: w.freeMonth };
  }

  /* ---------- consent ---------- */

  async consentOf(owner: string, userId: string, s: AiSettings) {
    const [c] = await this.db
      .select()
      .from(aiConsents)
      .where(and(eq(aiConsents.ownerUserId, owner), eq(aiConsents.userId, userId)))
      .orderBy(desc(aiConsents.at))
      .limit(1);
    if (!c || c.version !== s.consentVersion || c.pricePaise !== s.pricePerCreditPaise) return null;
    return c;
  }

  /** What the consent screen shows (and what is kept with the acceptance). */
  async consentTerms() {
    const s = await this.settings();
    return { version: s.consentVersion, pricePerCreditPaise: s.pricePerCreditPaise, costPerCreditPaise: s.costPerCreditPaise, monthly: s.monthly, keepDays: s.keepDays };
  }

  async giveConsent(ctx: Omit<AiCtx, 'feature'>, keepInput: boolean): Promise<void> {
    const owner = (await this.ownerOf(ctx.businessId)) ?? ctx.userId;
    const s = await this.settings();
    await this.db.insert(aiConsents).values({ ownerUserId: owner, userId: ctx.userId, version: s.consentVersion, pricePaise: s.pricePerCreditPaise, keepInput, device: ctx.device ?? null, ip: ctx.ip ?? null });
  }

  /* ---------- before a call ---------- */

  private refuse(status: number, code: string, message: string, extra?: Record<string, unknown>): never {
    throw new HttpError(status, code, message, {}, extra);
  }

  /** Checks that a call may go ahead; throws a coded error (ai_off, ai_paused, ai_staff, ai_consent, ai_credits) if not. */
  async gate(ctx: AiCtx, now = new Date()): Promise<AiPass> {
    void this.sweep(now);
    const owner = (await this.ownerOf(ctx.businessId)) ?? ctx.userId;
    const s = await this.settings();
    const w = await this.wallet(owner, now);
    if (w.status === 'off') this.refuse(403, 'ai_off', 'AI has been turned off for this account. Please contact ApnaGalla.');
    if (w.status === 'paused') this.refuse(403, 'ai_paused', 'AI is paused for unusual use. The owner can resume it in More → AI credits.', { paused: w.pausedDetail ?? null });
    if (ctx.role !== 'owner') {
      const rule = w.staffRules[ctx.userId];
      if (rule?.off) this.refuse(403, 'ai_staff', 'The owner has turned off AI for your login.');
      if (rule?.dailyCredits != null) {
        const used = await this.halvesSince(owner, istDayStart(now), ctx.userId);
        if (used >= rule.dailyCredits * 2) this.refuse(429, 'ai_staff', `Your AI limit for today (${rule.dailyCredits} credits) is used up.`);
      }
    }
    const charge = s.enabled && !w.staffTest;
    const consent = await this.consentOf(owner, ctx.userId, s);
    const pass: AiPass = { ctx, owner, settings: s, charge, consented: !!consent, keepInput: !!consent?.keepInput };
    if (!charge) return pass;
    await this.spikeCheck(ctx.businessId, owner, w, s, now);
    const need = s.minHalves[ctx.feature] ?? 2;
    const early = w.freeHalves + w.bonusHalves;
    if (!consent) {
      const [mine] = await this.db
        .select({ n: sql<number>`count(*)::int`, h: sql<number>`coalesce(sum(${aiCalls.halves}), 0)::int` })
        .from(aiCalls)
        .where(and(eq(aiCalls.ownerUserId, owner), eq(aiCalls.userId, ctx.userId), eq(aiCalls.result, 'charged')));
      if (Number(mine?.n ?? 0) >= 2 || Number(mine?.h ?? 0) > 8 || early < need) {
        this.refuse(403, 'ai_consent', 'Please read and accept the AI charges to go on.', { terms: await this.consentTerms(), balance: this.balanceOf(w) });
      }
      return pass;
    }
    if (early + w.paidHalves < need) {
      this.refuse(402, 'ai_credits', w.paidHalves + early > 0 ? 'Not enough AI credits left for this.' : 'AI credits are used up.', { balance: this.balanceOf(w), need: credits(need) });
    }
    return pass;
  }

  /** Halves used (charged) since a time, by the account or one login. */
  private async halvesSince(owner: string, since: Date, userId?: string): Promise<number> {
    const [r] = await this.db
      .select({ h: sql<number>`coalesce(sum(${aiCalls.halves}), 0)::int` })
      .from(aiCalls)
      .where(and(eq(aiCalls.ownerUserId, owner), eq(aiCalls.result, 'charged'), gte(aiCalls.at, since), userId ? eq(aiCalls.userId, userId) : undefined));
    return Number(r?.h ?? 0);
  }

  /** Pauses the account when use jumps (rules the owner already confirmed today are skipped). */
  private async spikeCheck(businessId: string, owner: string, w: Wallet, s: AiSettings, now: Date): Promise<void> {
    const today = istDate(now);
    const okToday = w.spikeOk?.date === today ? w.spikeOk.rules : [];
    const sp = s.spike;
    let tripped: { rule: SpikeRule; value: number; limit: number } | null = null;
    if (!okToday.includes('burst')) {
      const [b] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(aiCalls)
        .where(and(eq(aiCalls.ownerUserId, owner), inArray(aiCalls.result, ['charged', 'free']), gte(aiCalls.at, new Date(now.getTime() - sp.burstMinutes * 60_000))));
      if (Number(b?.n ?? 0) >= sp.burstCalls) tripped = { rule: 'burst', value: Number(b?.n ?? 0) + 1, limit: sp.burstCalls };
    }
    if (!tripped && !okToday.includes('hour')) {
      const h = await this.halvesSince(owner, new Date(now.getTime() - 3_600_000));
      if (h > sp.hourCredits * 2) tripped = { rule: 'hour', value: credits(h), limit: sp.hourCredits };
    }
    if (!tripped && !okToday.includes('usual')) {
      const start = istDayStart(now);
      const todayH = await this.halvesSince(owner, start);
      const [p] = await this.db
        .select({ h: sql<number>`coalesce(sum(${aiCalls.halves}), 0)::int` })
        .from(aiCalls)
        .where(and(eq(aiCalls.ownerUserId, owner), eq(aiCalls.result, 'charged'), gte(aiCalls.at, new Date(start.getTime() - 14 * DAY)), lt(aiCalls.at, start)));
      const usual = Number(p?.h ?? 0) / 14;
      if (todayH >= sp.usualMin * 2 && todayH > usual * sp.usualMultiple) tripped = { rule: 'usual', value: credits(todayH), limit: Math.round(credits(usual) * sp.usualMultiple * 10) / 10 };
    }
    if (!tripped) return;
    const detail = { ...tripped, at: now.toISOString(), businessId };
    await this.db.update(aiWallets).set({ status: 'paused', pausedAt: now, pausedDetail: detail, updatedAt: now }).where(eq(aiWallets.ownerUserId, owner));
    await this.notices?.add(businessId, 'ai', `paused:${now.toISOString()}`, { what: 'paused', rule: tripped.rule }).catch(() => undefined);
    this.refuse(403, 'ai_paused', 'AI is paused for unusual use. The owner can resume it in More → AI credits.', { paused: detail });
  }

  /* ---------- after a call ---------- */

  /** Records the call as proof and takes its credits (free → bonus → paid). Failed and refused calls cost nothing. */
  async settle(pass: AiPass, out: AiOutcome, now = new Date()): Promise<{ callId: string; charged: number; balance: Balance | null }> {
    const { ctx, owner, settings: s } = pass;
    const cost = costCentiPaise(out.meta, s);
    const halves = out.ok ? halvesFor(cost, s) : 0;
    const result = !out.ok ? (out.refused ? 'refused' : 'failed') : pass.charge ? 'charged' : 'free';
    const keep = pass.keepInput && !!out.input && out.ok;
    const models = [...new Set(out.meta?.usage.map((u) => u.model) ?? [])].join(',') || null;
    const tokens = out.meta?.usage.reduce(
      (a, u) => ({ input: a.input + u.input, output: a.output + u.output, cacheRead: a.cacheRead + u.cacheRead, cacheWrite: a.cacheWrite + u.cacheWrite }),
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    );
    let after: Wallet | null = null;
    const callId = await this.db.transaction(async (tx) => {
      const [call] = await tx
        .insert(aiCalls)
        .values({
          ownerUserId: owner,
          businessId: ctx.businessId,
          userId: ctx.userId,
          role: ctx.role,
          feature: ctx.feature,
          model: models,
          tokens: tokens ?? null,
          costCentiPaise: cost,
          halves,
          result,
          requestId: out.meta?.requestId ?? null,
          sessionId: ctx.sessionId ?? null,
          device: ctx.device?.slice(0, 120) ?? null,
          platform: ctx.platform ?? null,
          appVersion: ctx.appVersion?.slice(0, 60) ?? null,
          ip: ctx.ip ?? null,
          error: out.error?.slice(0, 500) ?? null,
          output: out.ok ? (out.output ?? null) : null,
          inputKept: keep,
          at: now,
        })
        .returning({ id: aiCalls.id });
      if (keep && out.input) {
        await tx.insert(aiInputs).values({
          callId: call!.id,
          mediaType: out.input.mediaType ?? null,
          data: out.input.base64 ? Buffer.from(out.input.base64, 'base64') : null,
          text: out.input.text ?? null,
          expiresAt: new Date(now.getTime() + s.keepDays * DAY),
        });
      }
      if (result !== 'charged' || halves <= 0) return call!.id;
      const [w] = await tx.select().from(aiWallets).where(eq(aiWallets.ownerUserId, owner)).for('update').limit(1);
      let left = halves;
      const take = (have: number) => {
        const t = Math.min(Math.max(have, 0), left);
        left -= t;
        return t;
      };
      const fromFree = take(w!.freeHalves);
      const fromBonus = take(w!.bonusHalves);
      // What is left comes off the paid pool (it may dip below zero by part of one call).
      const fromPaid = left;
      const rows = (
        [
          ['free', fromFree],
          ['bonus', fromBonus],
          ['paid', fromPaid],
        ] as const
      )
        .filter(([, n]) => n > 0)
        .map(([pool, n]) => ({ ownerUserId: owner, businessId: ctx.businessId, kind: 'use', pool, halves: -n, callId: call!.id, actorUserId: ctx.userId }));
      if (rows.length) await tx.insert(aiLedger).values(rows);
      after =
        (
          await tx
        .update(aiWallets)
        .set({ freeHalves: w!.freeHalves - fromFree, bonusHalves: w!.bonusHalves - fromBonus, paidHalves: w!.paidHalves - fromPaid, updatedAt: now })
            .where(eq(aiWallets.ownerUserId, owner))
            .returning()
        )[0] ?? null;
      return call!.id;
    });
    const a = after as Wallet | null;
    if (a) await this.lowCheck(ctx.businessId, a, s, now);
    return { callId, charged: credits(result === 'charged' ? halves : 0), balance: a ? this.balanceOf(a) : null };
  }

  private async lowCheck(businessId: string, w: Wallet, s: AiSettings, now: Date): Promise<void> {
    const total = w.freeHalves + w.bonusHalves + w.paidHalves;
    if (total >= s.lowBalance * 2) return;
    if (w.lowNoticeAt && now.getTime() - w.lowNoticeAt.getTime() < 3 * DAY) return;
    await this.db.update(aiWallets).set({ lowNoticeAt: now }).where(eq(aiWallets.ownerUserId, w.ownerUserId));
    await this.notices?.add(businessId, 'ai', `low:${istDate(now)}`, { what: 'low', left: String(credits(total)) }).catch(() => undefined);
  }

  /* ---------- the owner's answers and settings ---------- */

  /** The owner answers a pause: yes, it was us (that rule is skipped for the rest of today) or keep it paused. */
  async answerPause(businessId: string, userId: string, itWasUs: boolean, now = new Date()): Promise<Wallet> {
    const owner = (await this.ownerOf(businessId)) ?? userId;
    const w = await this.wallet(owner, now);
    if (w.status !== 'paused') return w;
    if (!itWasUs) return w;
    const today = istDate(now);
    const rule = String((w.pausedDetail as { rule?: string } | null)?.rule ?? '');
    // Only a spike-guard pause is the owner's to lift; a pause by ApnaGalla stays until ApnaGalla lifts it.
    if (!['burst', 'hour', 'usual'].includes(rule)) throw new HttpError(403, 'ai_paused_by_apnagalla', 'AI was paused by ApnaGalla. Please contact ApnaGalla.');
    const prev = w.spikeOk?.date === today ? w.spikeOk.rules : [];
    const [u] = await this.db
      .update(aiWallets)
      .set({ status: 'active', pausedAt: null, pausedDetail: null, spikeOk: { date: today, rules: [...new Set([...prev, rule])] }, updatedAt: now })
      .where(eq(aiWallets.ownerUserId, owner))
      .returning();
    await this.db.insert(aiLedger).values({ ownerUserId: owner, businessId, kind: 'resume', pool: 'none', halves: 0, actorUserId: userId, reason: rule });
    return u!;
  }

  /** ApnaGalla: pause, turn off or resume AI for an account. */
  async setStatus(owner: string, status: 'active' | 'paused' | 'off', by: string, reason: string): Promise<void> {
    await this.wallet(owner);
    const now = new Date();
    await this.db
      .update(aiWallets)
      .set(status === 'active' ? { status, pausedAt: null, pausedDetail: null, updatedAt: now } : { status, pausedAt: now, pausedDetail: { rule: 'admin', reason, at: now.toISOString() }, updatedAt: now })
      .where(eq(aiWallets.ownerUserId, owner));
    await this.db.insert(aiLedger).values({ ownerUserId: owner, kind: status === 'active' ? 'resume' : status, pool: 'none', halves: 0, actorUserId: by, reason: reason.slice(0, 500) });
  }

  /** ApnaGalla's own test account: AI is free and left out of revenue. */
  async setStaffTest(owner: string, staffTest: boolean): Promise<void> {
    await this.wallet(owner);
    await this.db.update(aiWallets).set({ staffTest, updatedAt: new Date() }).where(eq(aiWallets.ownerUserId, owner));
  }

  /** Has this account ever been given credits of this type? (once-per-seller rules) */
  async everAdded(owner: string, addType: string): Promise<boolean> {
    const [r] = await this.db
      .select({ id: aiLedger.id })
      .from(aiLedger)
      .where(and(eq(aiLedger.ownerUserId, owner), eq(aiLedger.kind, 'add'), eq(aiLedger.addType, addType)))
      .limit(1);
    return !!r;
  }

  async setStaffRule(businessId: string, staffUserId: string, rule: { off?: boolean; dailyCredits?: number | null }): Promise<void> {
    const owner = (await this.ownerOf(businessId)) ?? staffUserId;
    const w = await this.wallet(owner);
    const rules = { ...w.staffRules };
    const clean: { off?: boolean; dailyCredits?: number } = {};
    if (rule.off) clean.off = true;
    if (rule.dailyCredits != null && rule.dailyCredits > 0) clean.dailyCredits = Math.floor(rule.dailyCredits);
    if (Object.keys(clean).length) rules[staffUserId] = clean;
    else delete rules[staffUserId];
    await this.db.update(aiWallets).set({ staffRules: rules, updatedAt: new Date() }).where(eq(aiWallets.ownerUserId, owner));
  }

  async setKeepInput(businessId: string, userId: string, keepInput: boolean, ctx: Omit<AiCtx, 'feature'>): Promise<void> {
    const owner = (await this.ownerOf(businessId)) ?? userId;
    const s = await this.settings();
    const c = await this.consentOf(owner, userId, s);
    if (!c) return;
    await this.db.insert(aiConsents).values({ ownerUserId: owner, userId, version: s.consentVersion, pricePaise: s.pricePerCreditPaise, keepInput, device: ctx.device ?? null, ip: ctx.ip ?? null });
  }

  /** What More → AI credits shows. */
  async summary(businessId: string, userId: string, role: string) {
    const owner = (await this.ownerOf(businessId)) ?? userId;
    const s = await this.settings();
    const w = await this.wallet(owner);
    const c = await this.consentOf(owner, userId, s);
    const now = new Date();
    const [m] = await this.db
      .select({ h: sql<number>`coalesce(sum(${aiCalls.halves}), 0)::int`, n: sql<number>`count(*)::int` })
      .from(aiCalls)
      .where(and(eq(aiCalls.ownerUserId, owner), inArray(aiCalls.result, ['charged', 'free']), gte(aiCalls.at, new Date(Date.parse(`${istMonth(now)}-01T00:00:00Z`) - IST))));
    let staff: { userId: string; name: string | null; phone: string; off: boolean; dailyCredits: number | null }[] = [];
    if (role === 'owner') {
      const people = await this.db
        .select({ userId: users.id, name: users.name, phone: users.phone })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.businessId, businessId), eq(memberships.role, 'staff'), isNull(memberships.removedAt)));
      staff = people.map((p) => ({ ...p, off: !!w.staffRules[p.userId]?.off, dailyCredits: w.staffRules[p.userId]?.dailyCredits ?? null }));
    }
    return {
      enabled: s.enabled,
      status: w.status,
      paused: w.status === 'paused' ? (w.pausedDetail ?? null) : null,
      balance: this.balanceOf(w),
      monthlyCredits: credits(w.freeGrantedHalves),
      usedThisMonth: { credits: credits(Number(m?.h ?? 0)), calls: Number(m?.n ?? 0) },
      consent: c ? { at: c.at.toISOString(), keepInput: c.keepInput } : null,
      terms: await this.consentTerms(),
      lowBalance: s.lowBalance,
      isOwner: role === 'owner',
      staff,
      packs: s.packs,
      minPack: s.minPack,
      staffTest: w.staffTest,
    };
  }

  /** The account's AI use and credit movements, newest first. Staff see only their own calls. */
  async history(businessId: string, userId: string, role: string, opts: { before?: string; limit?: number } = {}) {
    const owner = (await this.ownerOf(businessId)) ?? userId;
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const before = opts.before ? new Date(opts.before) : null;
    const calls = await this.db
      .select({
        id: aiCalls.id,
        at: aiCalls.at,
        feature: aiCalls.feature,
        result: aiCalls.result,
        halves: aiCalls.halves,
        businessId: aiCalls.businessId,
        store: businesses.name,
        userId: aiCalls.userId,
        name: users.name,
        device: aiCalls.device,
        requestId: aiCalls.requestId,
        inputKept: aiCalls.inputKept,
      })
      .from(aiCalls)
      .leftJoin(users, eq(users.id, aiCalls.userId))
      .leftJoin(businesses, eq(businesses.id, aiCalls.businessId))
      .where(and(eq(aiCalls.ownerUserId, owner), role === 'owner' ? undefined : eq(aiCalls.userId, userId), before ? lt(aiCalls.at, before) : undefined))
      .orderBy(desc(aiCalls.at))
      .limit(limit);
    const moves =
      role === 'owner'
        ? await this.db
            .select({ id: aiLedger.id, at: aiLedger.at, kind: aiLedger.kind, pool: aiLedger.pool, halves: aiLedger.halves, addType: aiLedger.addType, reason: aiLedger.reason })
            .from(aiLedger)
            .where(and(eq(aiLedger.ownerUserId, owner), inArray(aiLedger.kind, ['grant', 'expire', 'welcome', 'purchase', 'add', 'resume']), before ? lt(aiLedger.at, before) : undefined))
            .orderBy(desc(aiLedger.at))
            .limit(limit)
        : [];
    return {
      calls: calls.map((c) => ({ ...c, at: c.at.toISOString(), credits: credits(c.halves) })),
      moves: moves.map((m) => ({ ...m, at: m.at.toISOString(), credits: credits(m.halves), reason: m.kind === 'add' ? null : m.reason })),
    };
  }

  /** One call with its proof (and the kept input, if still kept). */
  async callDetail(callId: string) {
    const [c] = await this.db.select().from(aiCalls).where(eq(aiCalls.id, callId)).limit(1);
    if (!c) return null;
    const [inp] = c.inputKept ? await this.db.select().from(aiInputs).where(eq(aiInputs.callId, callId)).limit(1) : [];
    return {
      ...c,
      at: c.at.toISOString(),
      credits: credits(c.halves),
      costPaise: c.costCentiPaise / 100,
      input: inp ? { mediaType: inp.mediaType, base64: inp.data ? Buffer.from(inp.data).toString('base64') : null, text: inp.text, expiresAt: inp.expiresAt.toISOString() } : null,
    };
  }

  /* ---------- credits coming in ---------- */

  /**
   * Adds credits to an account: bought (pool paid) or given by ApnaGalla (pool bonus, or paid for
   * paid_offline). Always in the ledger with who and why. Runs inside the caller's transaction if given.
   */
  async addCredits(
    a: { owner: string; credits: number; kind: 'purchase' | 'add'; addType?: string | null; reason?: string | null; actorUserId?: string | null; paymentId?: string | null; businessId?: string | null },
    tx: DB = this.db,
  ): Promise<void> {
    const halves = Math.round(a.credits * 2);
    if (halves <= 0) return;
    const pool = a.kind === 'purchase' || a.addType === 'paid_offline' ? 'paid' : 'bonus';
    await tx.insert(aiWallets).values({ ownerUserId: a.owner }).onConflictDoNothing();
    await tx
      .update(aiWallets)
      .set(pool === 'paid' ? { paidHalves: sql`${aiWallets.paidHalves} + ${halves}`, lowNoticeAt: null, updatedAt: new Date() } : { bonusHalves: sql`${aiWallets.bonusHalves} + ${halves}`, lowNoticeAt: null, updatedAt: new Date() })
      .where(eq(aiWallets.ownerUserId, a.owner));
    await tx.insert(aiLedger).values({
      ownerUserId: a.owner,
      businessId: a.businessId ?? null,
      kind: a.kind,
      pool,
      halves,
      paymentId: a.paymentId ?? null,
      actorUserId: a.actorUserId ?? null,
      addType: a.addType ?? null,
      reason: a.reason?.slice(0, 500) ?? null,
    });
  }

  /** Price of a recharge: credits × price, plus GST (paise). */
  async rechargeQuote(n: number) {
    const s = await this.settings();
    if (!Number.isInteger(n) || n < s.minPack || n > 100_000) throw new HttpError(400, 'pack', `Buy at least ${s.minPack} credits`);
    const amount = n * s.pricePerCreditPaise;
    const gst = Math.round((amount * s.gstPct) / 100);
    return { credits: n, amount, gst, total: amount + gst, pricePerCreditPaise: s.pricePerCreditPaise };
  }

  /* ---------- upkeep ---------- */

  /** At most hourly: deletes kept inputs past 30 days, and from the 25th reminds owners of free credits ending. */
  async sweep(now = new Date()): Promise<void> {
    if (now.getTime() - this.lastSweep < 3_600_000) return;
    this.lastSweep = now.getTime();
    try {
      await this.db.delete(aiInputs).where(lt(aiInputs.expiresAt, now));
      if (Number(istDate(now).slice(8, 10)) < 25 || !this.notices) return;
      const month = istMonth(now);
      const ws = await this.db.select().from(aiWallets).where(and(eq(aiWallets.freeMonth, month), sql`${aiWallets.freeHalves} > 0`));
      for (const w of ws) {
        const [store] = await this.storesOf(w.ownerUserId);
        if (store) await this.notices.add(store.id, 'ai', `expiring:${month}`, { what: 'expiring', left: String(credits(w.freeHalves)) }).catch(() => undefined);
      }
    } catch {
      /* upkeep is retried next hour */
    }
  }
}
