import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DB } from '../db/client';
import { aiCalls, aiConsents, aiCreditRequests, aiLedger, aiWallets, businesses, memberships, sessions, subscriptions, users } from '../db/schema';
import { HttpError, badRequest, conflict, forbidden } from '../errors';
import type { BillingService } from '../billing/billing';
import type { AiCreditService } from './aiCredits';
import { ONCE_PER_SELLER, maskPhone, type AddType, type TeamService, type TeamWho } from './team';

const IST = 330 * 60_000;
const DAY = 86_400_000;
const monthStart = (now: Date) => new Date(Date.parse(`${new Date(now.getTime() + IST).toISOString().slice(0, 7)}-01T00:00:00Z`) - IST);
const dayStart = (now: Date) => new Date(Date.parse(`${new Date(now.getTime() + IST).toISOString().slice(0, 10)}T00:00:00Z`) - IST);
const rupees = (centiPaise: number) => Math.round(centiPaise / 100) / 100;

/**
 * R18 Admin → Sellers: each store's app use and AI use (cost, revenue, margin), its AI calls as proof,
 * and credits added by ApnaGalla within each role's limits (above a limit, they wait for approval).
 */
export class AdminSellerService {
  constructor(
    private readonly db: DB,
    private readonly ai: AiCreditService,
    private readonly billing: BillingService,
    private readonly team: TeamService,
  ) {}

  /** Sales see only their own sellers: their partner code, or stores they created. */
  private ownFilter(who: TeamWho) {
    if (!who.roles.every((r) => r === 'sales')) return sql``;
    return sql`and (s.partner_code = ${who.partnerCode ?? '-'} or exists (select 1 from audit_log a where a.business_id = b.id and a.action = 'admin.store_created' and a.actor_user_id = ${who.userId}))`;
  }

  async assertOwn(who: TeamWho, businessId: string): Promise<void> {
    if (!who.roles.every((r) => r === 'sales')) return;
    const r = await this.db.execute<{ ok: number }>(
      sql`select 1 as ok from businesses b left join subscriptions s on s.business_id = b.id where b.id = ${businessId} ${this.ownFilter(who)}`,
    );
    if (!r.rows.length) throw forbidden('This seller is not one of yours', 'not_own_seller');
  }

  async list(who: TeamWho, q?: string, now = new Date()) {
    const s = await this.ai.settings();
    const from = monthStart(now);
    const fromDate = new Date(from.getTime() + IST).toISOString().slice(0, 10);
    const search = q?.trim() ? `%${q.trim()}%` : null;
    const rows = await this.db.execute<{
      id: string;
      name: string;
      city: string | null;
      suspended_at: string | null;
      owner_id: string | null;
      owner_name: string | null;
      owner_phone: string | null;
      plan_id: string | null;
      period_end: string | null;
      partner_code: string | null;
      bills: number;
      last_active: string | null;
      halves: number;
      cost: number;
      calls: number;
      status: string | null;
      left_halves: number | null;
      staff_test: boolean | null;
      keep: boolean | null;
    }>(sql`
      select b.id, b.name, b.city, b.suspended_at, m.user_id as owner_id, u.name as owner_name, u.phone as owner_phone,
        s.plan_id, s.period_end, s.partner_code,
        (select count(*) from sync_records r where r.business_id = b.id and r.table_name = 'invoices' and r.deleted = false
           and r.data->>'status' = 'saved' and r.data->>'date' >= ${fromDate})::int as bills,
        (select max(se.last_seen_at) from sessions se join memberships mm on mm.user_id = se.user_id
           where mm.business_id = b.id and mm.removed_at is null) as last_active,
        coalesce(c.halves, 0)::int as halves, coalesce(c.cost, 0)::int as cost, coalesce(c.calls, 0)::int as calls,
        w.status, (w.free_halves + w.bonus_halves + w.paid_halves)::int as left_halves, w.staff_test,
        (select keep_input from ai_consents k where k.owner_user_id = m.user_id order by k.at desc limit 1) as keep
      from businesses b
      left join lateral (select user_id from memberships where business_id = b.id and role = 'owner' and removed_at is null order by created_at limit 1) m on true
      left join users u on u.id = m.user_id
      left join subscriptions s on s.business_id = b.id
      left join ai_wallets w on w.owner_user_id = m.user_id
      left join (select business_id, sum(halves) filter (where result = 'charged') as halves, sum(cost_centi_paise) as cost, count(*) as calls
                 from ai_calls where at >= ${from} group by business_id) c on c.business_id = b.id
      where (${search}::text is null or b.name ilike ${search} or u.phone ilike ${search} or b.city ilike ${search}) ${this.ownFilter(who)}
      order by coalesce(c.cost, 0) desc, b.created_at desc
      limit 500`);
    const sellers = rows.rows.map((r) => {
      const revenuePaise = (Number(r.halves) / 2) * s.pricePerCreditPaise;
      const costRs = rupees(Number(r.cost));
      return {
        businessId: r.id,
        name: r.name,
        city: r.city,
        ownerUserId: r.owner_id,
        ownerName: r.owner_name,
        ownerPhone: who.fullPhones ? r.owner_phone : maskPhone(r.owner_phone),
        planId: r.plan_id ?? 'free',
        planEnds: r.period_end ? new Date(r.period_end).toISOString() : null,
        partnerCode: r.partner_code,
        billsThisMonth: Number(r.bills),
        lastActive: r.last_active ? new Date(r.last_active).toISOString() : null,
        aiCalls: Number(r.calls),
        creditsUsed: Number(r.halves) / 2,
        creditsLeft: r.left_halves == null ? null : Number(r.left_halves) / 2,
        aiCostRs: costRs,
        aiRevenueRs: r.staff_test ? 0 : revenuePaise / 100,
        marginRs: r.staff_test ? -costRs : Math.round((revenuePaise / 100 - costRs) * 100) / 100,
        aiStatus: r.status ?? 'active',
        suspended: !!r.suspended_at,
        keepDeclined: r.keep === false,
        staffTest: !!r.staff_test,
      };
    });
    return { sellers, totals: await this.totals(who, now) };
  }

  /** Totals at the top of Admin → Sellers (and all a Viewer sees). Test accounts are left out of revenue. */
  async totals(who: TeamWho, now = new Date()) {
    const s = await this.ai.settings();
    const from = monthStart(now);
    const today = dayStart(now);
    const [c] = await this.db
      .select({
        costToday: sql<number>`coalesce(sum(${aiCalls.costCentiPaise}) filter (where ${aiCalls.at} >= ${today}), 0)::bigint`,
        costMonth: sql<number>`coalesce(sum(${aiCalls.costCentiPaise}), 0)::bigint`,
        halvesMonth: sql<number>`coalesce(sum(${aiCalls.halves}) filter (where ${aiCalls.result} = 'charged'), 0)::int`,
        calls: sql<number>`count(*)::int`,
      })
      .from(aiCalls)
      .leftJoin(aiWallets, eq(aiWallets.ownerUserId, aiCalls.ownerUserId))
      .where(and(sql`${aiCalls.at} >= ${from}`, sql`coalesce(${aiWallets.staffTest}, false) = false`));
    const sales = await this.db.execute<{ amount: number; n: number }>(
      sql`select coalesce(sum(amount), 0)::bigint as amount, count(*)::int as n from platform_payments where plan_id = 'credits' and status = 'paid' and paid_at >= ${from}`,
    );
    const [paused] = await this.db.select({ n: sql<number>`count(*)::int` }).from(aiWallets).where(eq(aiWallets.status, 'paused'));
    const [owed] = await this.db.select({ h: sql<number>`coalesce(sum(greatest(${aiWallets.paidHalves}, 0)), 0)::bigint` }).from(aiWallets).where(eq(aiWallets.staffTest, false));
    const top = await this.db.execute<{ owner_user_id: string; name: string | null; phone: string; halves: number; cost: number }>(
      sql`select c.owner_user_id, u.name, u.phone, sum(c.halves)::int as halves, sum(c.cost_centi_paise)::bigint as cost from ai_calls c join users u on u.id = c.owner_user_id
          where c.at >= ${from} group by c.owner_user_id, u.name, u.phone order by cost desc limit 10`,
    );
    const costMonthRs = rupees(Number(c?.costMonth ?? 0));
    const usedRevenueRs = ((Number(c?.halvesMonth ?? 0) / 2) * s.pricePerCreditPaise) / 100;
    return {
      enabled: s.enabled,
      aiCostTodayRs: rupees(Number(c?.costToday ?? 0)),
      aiCostMonthRs: costMonthRs,
      aiCallsMonth: Number(c?.calls ?? 0),
      creditsUsedMonth: Number(c?.halvesMonth ?? 0) / 2,
      creditValueUsedRs: usedRevenueRs,
      marginMonthRs: Math.round((usedRevenueRs - costMonthRs) * 100) / 100,
      creditSalesMonthRs: Number(sales.rows[0]?.amount ?? 0) / 100,
      creditSalesCount: Number(sales.rows[0]?.n ?? 0),
      /** Unused bought credits at their sale price: advance received, not yet earned. */
      advanceHeldRs: ((Number(owed?.h ?? 0) / 2) * s.pricePerCreditPaise) / 100,
      pausedNow: Number(paused?.n ?? 0),
      top: who.perms.includes('sellers.view')
        ? top.rows.map((t) => ({ ownerUserId: t.owner_user_id, name: t.name, phone: who.fullPhones ? t.phone : maskPhone(t.phone), credits: Number(t.halves) / 2, costRs: rupees(Number(t.cost)) }))
        : [],
    };
  }

  /** One store: app use, AI use, calls, consents and credits of its account. */
  async detail(who: TeamWho, businessId: string, now = new Date()) {
    await this.assertOwn(who, businessId);
    const [biz] = await this.db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
    if (!biz) throw new HttpError(404, 'not_found', 'No such store');
    const owner = await this.ai.ownerOf(businessId);
    const s = await this.ai.settings();
    const phone = (p: string | null) => (who.fullPhones ? p : maskPhone(p));
    const w = owner ? await this.ai.wallet(owner, now) : null;
    const [ownerRow] = owner ? await this.db.select({ name: users.name, phone: users.phone }).from(users).where(eq(users.id, owner)).limit(1) : [];
    const stores = owner ? await this.ai.storesOf(owner) : [];
    const subs = stores.length ? await this.db.select().from(subscriptions).where(inArray(subscriptions.businessId, stores.map((x) => x.id))) : [];
    const people = await this.db
      .select({ userId: users.id, name: users.name, phone: users.phone, role: memberships.role, active: sql<boolean>`${memberships.deactivatedAt} is null` })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.businessId, businessId), isNull(memberships.removedAt)));
    const devices = people.length
      ? await this.db
          .select({ userId: sessions.userId, device: sessions.deviceName, client: sessions.client, appVersion: sessions.appVersion, lastSeenAt: sessions.lastSeenAt })
          .from(sessions)
          .where(and(inArray(sessions.userId, people.map((p) => p.userId)), isNull(sessions.revokedAt)))
          .orderBy(desc(sessions.lastSeenAt))
          .limit(50)
      : [];
    const mFrom = monthStart(now);
    const lastFrom = monthStart(new Date(mFrom.getTime() - DAY));
    const d = (x: Date) => new Date(x.getTime() + IST).toISOString().slice(0, 10);
    const use = await this.db.execute<{ bills_month: number; bills_last: number; bills_total: number; items: number; customers: number; active_days: number }>(sql`
      select
        count(*) filter (where table_name = 'invoices' and data->>'status' = 'saved' and data->>'date' >= ${d(mFrom)})::int as bills_month,
        count(*) filter (where table_name = 'invoices' and data->>'status' = 'saved' and data->>'date' >= ${d(lastFrom)} and data->>'date' < ${d(mFrom)})::int as bills_last,
        count(*) filter (where table_name = 'invoices' and data->>'status' = 'saved')::int as bills_total,
        count(*) filter (where table_name = 'items')::int as items,
        count(*) filter (where table_name = 'customers')::int as customers,
        count(distinct (received_at + interval '330 minutes')::date) filter (where received_at >= ${new Date(now.getTime() - 30 * DAY)})::int as active_days
      from sync_records where business_id = ${businessId} and deleted = false`);
    const daily = await this.db.execute<{ day: string; feature: string; halves: number; cost: number; calls: number }>(sql`
      select to_char(at + interval '330 minutes', 'YYYY-MM-DD') as day, feature, sum(halves)::int as halves, sum(cost_centi_paise)::bigint as cost, count(*)::int as calls
      from ai_calls where business_id = ${businessId} and at >= ${new Date(now.getTime() - 30 * DAY)} group by 1, 2 order by 1`);
    const [month] = await this.db
      .select({ halves: sql<number>`coalesce(sum(${aiCalls.halves}) filter (where ${aiCalls.result} = 'charged'), 0)::int`, cost: sql<number>`coalesce(sum(${aiCalls.costCentiPaise}), 0)::bigint` })
      .from(aiCalls)
      .where(and(eq(aiCalls.businessId, businessId), sql`${aiCalls.at} >= ${mFrom}`));
    const costRs = rupees(Number(month?.cost ?? 0));
    const revenueRs = w?.staffTest ? 0 : ((Number(month?.halves ?? 0) / 2) * s.pricePerCreditPaise) / 100;
    const seesCalls = who.perms.includes('ai.calls');
    const calls =
      seesCalls && owner
        ? await this.db
            .select({
              id: aiCalls.id,
              at: aiCalls.at,
              businessId: aiCalls.businessId,
              userId: aiCalls.userId,
              name: users.name,
              role: aiCalls.role,
              feature: aiCalls.feature,
              model: aiCalls.model,
              tokens: aiCalls.tokens,
              cost: aiCalls.costCentiPaise,
              halves: aiCalls.halves,
              result: aiCalls.result,
              requestId: aiCalls.requestId,
              device: aiCalls.device,
              platform: aiCalls.platform,
              appVersion: aiCalls.appVersion,
              ip: aiCalls.ip,
              error: aiCalls.error,
              inputKept: aiCalls.inputKept,
            })
            .from(aiCalls)
            .leftJoin(users, eq(users.id, aiCalls.userId))
            .where(eq(aiCalls.ownerUserId, owner))
            .orderBy(desc(aiCalls.at))
            .limit(200)
        : [];
    const consents = owner
      ? await this.db
          .select({ userId: aiConsents.userId, name: users.name, version: aiConsents.version, pricePaise: aiConsents.pricePaise, keepInput: aiConsents.keepInput, device: aiConsents.device, ip: aiConsents.ip, at: aiConsents.at })
          .from(aiConsents)
          .leftJoin(users, eq(users.id, aiConsents.userId))
          .where(eq(aiConsents.ownerUserId, owner))
          .orderBy(desc(aiConsents.at))
          .limit(100)
      : [];
    const ledger = owner
      ? await this.db
          .select({ id: aiLedger.id, at: aiLedger.at, kind: aiLedger.kind, pool: aiLedger.pool, halves: aiLedger.halves, addType: aiLedger.addType, reason: aiLedger.reason, actorUserId: aiLedger.actorUserId, actorName: users.name })
          .from(aiLedger)
          .leftJoin(users, eq(users.id, aiLedger.actorUserId))
          .where(and(eq(aiLedger.ownerUserId, owner), sql`${aiLedger.kind} <> 'use'`))
          .orderBy(desc(aiLedger.at))
          .limit(200)
      : [];
    const requests = owner ? await this.db.select().from(aiCreditRequests).where(eq(aiCreditRequests.ownerUserId, owner)).orderBy(desc(aiCreditRequests.at)).limit(50) : [];
    const u = use.rows[0];
    return {
      store: { businessId, name: biz.name, city: biz.city, state: biz.state, createdAt: biz.createdAt.toISOString(), suspended: !!biz.suspendedAt, suspendedReason: biz.suspendedReason },
      owner: owner ? { userId: owner, name: ownerRow?.name ?? null, phone: phone(ownerRow?.phone ?? null) } : null,
      stores: stores.map((x) => {
        const sub = subs.find((y) => y.businessId === x.id);
        return { businessId: x.id, name: x.name, planId: sub?.planId ?? 'free', planEnds: sub?.periodEnd?.toISOString() ?? null };
      }),
      people: people.map((p) => ({ ...p, phone: phone(p.phone) })),
      devices: devices.map((x) => ({ ...x, lastSeenAt: x.lastSeenAt.toISOString() })),
      appUse: {
        billsThisMonth: Number(u?.bills_month ?? 0),
        billsLastMonth: Number(u?.bills_last ?? 0),
        billsTotal: Number(u?.bills_total ?? 0),
        items: Number(u?.items ?? 0),
        customers: Number(u?.customers ?? 0),
        activeDays30: Number(u?.active_days ?? 0),
      },
      ai: {
        status: w?.status ?? 'active',
        paused: w?.pausedDetail ?? null,
        staffTest: !!w?.staffTest,
        balance: w ? this.ai.balanceOf(w) : null,
        monthlyCredits: w ? w.freeGrantedHalves / 2 : 0,
        month: { credits: Number(month?.halves ?? 0) / 2, costRs, revenueRs, marginRs: Math.round((revenueRs - costRs) * 100) / 100 },
        daily: daily.rows.map((r) => ({ day: r.day, feature: r.feature, credits: Number(r.halves) / 2, costRs: rupees(Number(r.cost)), calls: Number(r.calls) })),
      },
      calls: calls.map((c) => ({ ...c, at: c.at.toISOString(), credits: c.halves / 2, costRs: rupees(c.cost), ip: who.fullPhones ? c.ip : null })),
      consents: consents.map((c) => ({ ...c, at: c.at.toISOString(), ip: who.fullPhones ? c.ip : null })),
      ledger: ledger.map((l) => ({ ...l, at: l.at.toISOString(), credits: l.halves / 2 })),
      requests: requests.map((r) => ({ ...r, at: r.at.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null })),
      seesCalls,
      seesInputs: who.perms.includes('ai.inputs'),
    };
  }

  /* ---------- credits added by ApnaGalla ---------- */

  async addCredits(
    who: TeamWho,
    businessId: string,
    b: { credits: number; addType: AddType; reason: string; paymentRef?: string | null; amountPaise?: number | null },
    ip: string | null,
  ): Promise<{ status: 'added' | 'waiting' }> {
    this.team.require(who, 'credits.add');
    await this.assertOwn(who, businessId);
    const owner = await this.ai.ownerOf(businessId);
    if (!owner) throw badRequest('no_owner', 'This store has no owner');
    if (b.addType === 'paid_offline' && !b.paymentRef?.trim()) throw badRequest('payment_ref', 'Give the payment reference (UTR, receipt number)');
    const cap = ONCE_PER_SELLER[b.addType];
    if (cap != null && b.credits > cap) throw badRequest('too_many', `At most ${cap} credits for this type`);
    if (this.team.onceRule(who, b.addType) && (await this.ai.everAdded(owner, b.addType))) throw conflict('once_only', 'This seller has already been given this type of credits once');
    const mode = this.team.creditLimit(who, b.addType, b.credits);
    if (mode === 'approval') {
      const [r] = await this.db
        .insert(aiCreditRequests)
        .values({ ownerUserId: owner, credits: b.credits, addType: b.addType, reason: b.reason, paymentRef: b.paymentRef ?? null, amountPaise: b.amountPaise ?? null, requestedBy: who.userId })
        .returning({ id: aiCreditRequests.id });
      await this.team.log(who, 'credits.requested', { businessId, ownerUserId: owner, detail: { requestId: r!.id, credits: b.credits, addType: b.addType, reason: b.reason }, ip });
      return { status: 'waiting' };
    }
    await this.apply(owner, businessId, who.userId, b);
    await this.team.log(who, 'credits.added', { businessId, ownerUserId: owner, detail: { credits: b.credits, addType: b.addType, reason: b.reason, paymentRef: b.paymentRef ?? null }, ip });
    return { status: 'added' };
  }

  private async apply(owner: string, businessId: string, actorUserId: string, b: { credits: number; addType: string; reason: string; paymentRef?: string | null; amountPaise?: number | null }) {
    if (b.addType === 'paid_offline') {
      let q = await this.ai.rechargeQuote(b.credits).catch(() => null);
      const s = await this.ai.settings();
      if (b.amountPaise) {
        const amount = Math.round((b.amountPaise * 100) / (100 + s.gstPct));
        q = { credits: b.credits, amount, gst: b.amountPaise - amount, total: b.amountPaise, pricePerCreditPaise: s.pricePerCreditPaise };
      }
      if (!q) {
        const amount = b.credits * s.pricePerCreditPaise;
        const gst = Math.round((amount * s.gstPct) / 100);
        q = { credits: b.credits, amount, gst, total: amount + gst, pricePerCreditPaise: s.pricePerCreditPaise };
      }
      await this.billing.recordOfflineCredits(businessId, q, b.paymentRef!.trim());
      return;
    }
    await this.ai.addCredits({ owner, credits: b.credits, kind: 'add', addType: b.addType, reason: b.reason, actorUserId, businessId });
  }

  async requests(status = 'waiting') {
    const rows = await this.db
      .select({ r: aiCreditRequests, ownerName: users.name })
      .from(aiCreditRequests)
      .leftJoin(users, eq(users.id, aiCreditRequests.ownerUserId))
      .where(eq(aiCreditRequests.status, status))
      .orderBy(desc(aiCreditRequests.at))
      .limit(200);
    return rows.map(({ r, ownerName }) => ({ ...r, ownerName, at: r.at.toISOString(), decidedAt: r.decidedAt?.toISOString() ?? null }));
  }

  async decide(who: TeamWho, id: string, approve: boolean, ip: string | null): Promise<void> {
    this.team.require(who, 'credits.approve');
    const [r] = await this.db.select().from(aiCreditRequests).where(eq(aiCreditRequests.id, id)).limit(1);
    if (!r || r.status !== 'waiting') throw conflict('decided', 'This request has already been decided');
    if (r.requestedBy === who.userId && !who.roles.includes('owner')) throw forbidden('Someone else must approve your own request');
    if (approve && this.team.creditLimit(who, r.addType as AddType, r.credits) !== 'now') throw forbidden('This is above your limit; an Admin or Owner must approve it');
    const [store] = await this.ai.storesOf(r.ownerUserId);
    await this.db.update(aiCreditRequests).set({ status: approve ? 'approved' : 'rejected', decidedBy: who.userId, decidedAt: new Date() }).where(eq(aiCreditRequests.id, id));
    if (approve) await this.apply(r.ownerUserId, store?.id ?? '', r.requestedBy, r);
    await this.team.log(who, approve ? 'credits.approved' : 'credits.rejected', { businessId: store?.id ?? null, ownerUserId: r.ownerUserId, detail: { requestId: id, credits: r.credits, addType: r.addType }, ip });
  }

  /** Admin → Credits added: every credit ApnaGalla added, filterable by member, type and month. */
  async added(who: TeamWho, f: { actor?: string; type?: string; month?: string }) {
    const month = f.month && /^\d{4}-\d{2}$/.test(f.month) ? f.month : null;
    const rows = await this.db.execute<{ id: string; at: string; owner_user_id: string; owner_name: string | null; business_id: string | null; store: string | null; halves: number; add_type: string; reason: string | null; actor_name: string | null; actor_phone: string | null }>(sql`
      select l.id, l.at, l.owner_user_id, o.name as owner_name, l.business_id, b.name as store, l.halves, l.add_type, l.reason, a.name as actor_name, a.phone as actor_phone
      from ai_ledger l left join users o on o.id = l.owner_user_id left join users a on a.id = l.actor_user_id left join businesses b on b.id = l.business_id
      where l.kind = 'add'
        ${f.type ? sql`and l.add_type = ${f.type}` : sql``}
        ${f.actor ? sql`and a.phone = ${f.actor}` : sql``}
        ${month ? sql`and to_char(l.at + interval '330 minutes', 'YYYY-MM') = ${month}` : sql``}
      order by l.at desc limit 500`);
    return rows.rows.map((r) => ({
      id: r.id,
      at: new Date(r.at).toISOString(),
      ownerUserId: r.owner_user_id,
      ownerName: r.owner_name,
      businessId: r.business_id,
      store: r.store,
      credits: Number(r.halves) / 2,
      addType: r.add_type,
      reason: r.reason,
      by: r.actor_name ?? (who.fullPhones ? r.actor_phone : maskPhone(r.actor_phone)),
    }));
  }
}
