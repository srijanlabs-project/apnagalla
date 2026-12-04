import { and, desc, eq, isNull, lt } from 'drizzle-orm';
import type { DB } from '../db/client';
import { adminActions, sessions, teamMembers, users } from '../db/schema';
import { HttpError, forbidden } from '../errors';

/**
 * R18 ApnaGalla's team in Admin (docs/ai-credits-design.md §7c). The numbers in ADMIN_PHONES are
 * Owners (everything; can't be removed from the app). Others are added by phone with one or more
 * roles; they sign in with OTP on the web, and their sessions end after 12 hours.
 */
export const TEAM_ROLES = ['admin', 'support', 'commercial', 'sales', 'operations', 'viewer'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number] | 'owner';

export const PERMS = [
  'sellers.view',
  'sellers.phone',
  'ai.calls',
  'ai.inputs',
  'sellers.audit',
  'ai.pause',
  'stores.suspend',
  'stores.create',
  'credits.add',
  'credits.approve',
  'plan.set',
  'plan.trial',
  'payments.approve',
  'plans.edit',
  'coupons.edit',
  'ai.settings.price',
  'ai.settings.ops',
  'staff.test',
  'releases',
  'catalog',
  'errors',
  'reports',
  'team.manage',
  'activity.all',
] as const;
export type Perm = (typeof PERMS)[number];

const ROLE_PERMS: Record<Exclude<TeamRole, 'owner' | 'admin'>, Perm[]> = {
  support: ['sellers.view', 'sellers.phone', 'ai.calls', 'ai.inputs', 'sellers.audit', 'ai.pause', 'stores.create', 'credits.add', 'errors'],
  commercial: ['sellers.view', 'sellers.phone', 'ai.calls', 'stores.suspend', 'credits.add', 'credits.approve', 'plan.set', 'plan.trial', 'payments.approve', 'plans.edit', 'coupons.edit', 'ai.settings.price', 'reports'],
  sales: ['sellers.view', 'stores.create', 'credits.add', 'plan.trial', 'coupons.edit', 'reports'],
  operations: ['sellers.view', 'ai.calls', 'sellers.audit', 'ai.pause', 'ai.settings.ops', 'releases', 'catalog', 'errors'],
  viewer: ['reports'],
};

export type AddType = 'fault_fix' | 'goodwill' | 'promotion' | 'support_testing' | 'paid_offline';
export const ADD_TYPES: AddType[] = ['fault_fix', 'goodwill', 'promotion', 'support_testing', 'paid_offline'];
/** Most credits a role may add at once by type; `once`: only once per seller. Absent = not allowed. */
const CREDIT_LIMITS: Record<Exclude<TeamRole, 'owner' | 'admin'>, Partial<Record<AddType, { max: number; once?: boolean }>>> = {
  support: { fault_fix: { max: 20 }, goodwill: { max: 10 }, support_testing: { max: 10, once: true } },
  commercial: { fault_fix: { max: 200 }, goodwill: { max: 200 }, promotion: { max: 200 }, paid_offline: { max: 100_000 } },
  sales: { promotion: { max: 25, once: true } },
  operations: {},
  viewer: {},
};
/** For everyone, Owners and Admins too. */
export const ONCE_PER_SELLER: Partial<Record<AddType, number>> = { support_testing: 10 };

export interface TeamWho {
  userId: string;
  phone: string;
  name: string | null;
  roles: TeamRole[];
  perms: Perm[];
  partnerCode: string | null;
  /** Sees seller phone numbers in full. */
  fullPhones: boolean;
}

/** 98•••••113 */
export const maskPhone = (p: string | null | undefined): string | null => {
  if (!p) return null;
  const d = p.replace(/\D/g, '').slice(-10);
  return d.length < 6 ? '•••' : `${d.slice(0, 2)}•••••${d.slice(-3)}`;
};

export const TEAM_SESSION_MS = 12 * 3_600_000;

export class TeamService {
  constructor(
    private readonly db: DB,
    private readonly ownerPhones: ReadonlySet<string>,
  ) {}

  permsOf(roles: TeamRole[]): Perm[] {
    if (roles.includes('owner') || roles.includes('admin')) return [...PERMS];
    const set = new Set<Perm>();
    for (const r of roles) for (const p of ROLE_PERMS[r as keyof typeof ROLE_PERMS] ?? []) set.add(p);
    return [...set];
  }

  /** The signed-in person's place in the team, or null if they're not in it. */
  async who(userId: string): Promise<TeamWho | null> {
    const [u] = await this.db.select({ phone: users.phone, name: users.name }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
    if (!u) return null;
    let roles: TeamRole[];
    let partnerCode: string | null = null;
    let name = u.name;
    if (this.ownerPhones.has(u.phone)) roles = ['owner'];
    else {
      const [m] = await this.db.select().from(teamMembers).where(and(eq(teamMembers.phone, u.phone), eq(teamMembers.active, true))).limit(1);
      if (!m || !m.roles.length) return null;
      roles = m.roles.filter((r): r is TeamRole => (TEAM_ROLES as readonly string[]).includes(r));
      partnerCode = m.partnerCode;
      name = m.name || name;
      void this.db.update(teamMembers).set({ lastSeenAt: new Date() }).where(eq(teamMembers.phone, u.phone)).catch(() => undefined);
    }
    const perms = this.permsOf(roles);
    return { userId, phone: u.phone, name, roles, perms, partnerCode, fullPhones: perms.includes('sellers.phone') };
  }

  async isTeam(userId: string): Promise<boolean> {
    return !!(await this.who(userId));
  }

  /** Team members (not Owners) are signed out 12 hours after signing in. */
  async checkSession(who: TeamWho, sessionId: string, now = new Date()): Promise<void> {
    if (who.roles.includes('owner')) return;
    const [s] = await this.db.select({ createdAt: sessions.createdAt }).from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    if (!s || now.getTime() - s.createdAt.getTime() > TEAM_SESSION_MS) {
      await this.db.update(sessions).set({ revokedAt: now, revokedReason: 'logout' }).where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
      throw new HttpError(401, 'session_expired', 'Admin sign-in lasts 12 hours. Please sign in again.');
    }
  }

  require(who: TeamWho, perm: Perm): void {
    if (!who.perms.includes(perm)) throw forbidden('Your role does not allow this', 'no_permission');
  }

  /** May this person add these credits now, or must it wait for approval? Throws if not allowed at all. */
  creditLimit(who: TeamWho, type: AddType, credits: number): 'now' | 'approval' {
    if (who.roles.includes('owner') || who.roles.includes('admin')) return 'now';
    let best: { max: number; once?: boolean } | undefined;
    for (const r of who.roles) {
      const l = CREDIT_LIMITS[r as keyof typeof CREDIT_LIMITS]?.[type];
      if (l && (!best || l.max > best.max)) best = l;
    }
    if (!best) throw forbidden('Your role cannot add this type of credits', 'no_permission');
    return credits <= best.max ? 'now' : 'approval';
  }

  /** Once-per-seller rule for this role and type (support testing for all; promotion for Sales). */
  onceRule(who: TeamWho, type: AddType): boolean {
    if (type in ONCE_PER_SELLER) return true;
    if (who.roles.includes('owner') || who.roles.includes('admin') || who.roles.includes('commercial')) return false;
    return who.roles.some((r) => CREDIT_LIMITS[r as keyof typeof CREDIT_LIMITS]?.[type]?.once);
  }

  /* ---------- team members ---------- */

  async list() {
    const owners = [...this.ownerPhones].map((phone) => ({ phone, name: 'Owner', roles: ['owner'], partnerCode: null, active: true, owner: true, lastSeenAt: null, createdAt: null }));
    const rows = await this.db.select().from(teamMembers).orderBy(desc(teamMembers.createdAt));
    return [
      ...owners,
      ...rows.map((m) => ({ phone: m.phone, name: m.name, roles: m.roles, partnerCode: m.partnerCode, active: m.active, owner: false, lastSeenAt: m.lastSeenAt?.toISOString() ?? null, createdAt: m.createdAt.toISOString() })),
    ];
  }

  async save(by: TeamWho, m: { phone: string; name: string; roles: string[]; partnerCode?: string | null; active?: boolean }): Promise<void> {
    if (this.ownerPhones.has(m.phone)) throw forbidden('Owners are set on the server and cannot be changed here');
    const roles = [...new Set(m.roles)].filter((r) => (TEAM_ROLES as readonly string[]).includes(r));
    if (roles.includes('admin') && !by.roles.includes('owner') && !by.roles.includes('admin')) throw forbidden('Only an Owner or Admin can make an Admin');
    const active = m.active ?? true;
    await this.db
      .insert(teamMembers)
      .values({ phone: m.phone, name: m.name, roles, partnerCode: m.partnerCode?.trim().toUpperCase() || null, active, createdBy: by.userId })
      .onConflictDoUpdate({ target: teamMembers.phone, set: { name: m.name, roles, partnerCode: m.partnerCode?.trim().toUpperCase() || null, active } });
    if (!active || !roles.length) {
      // Turned off: signed out of the web at once.
      const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.phone, m.phone)).limit(1);
      if (u) await this.db.update(sessions).set({ revokedAt: new Date(), revokedReason: 'deactivated' }).where(and(eq(sessions.userId, u.id), eq(sessions.client, 'web'), isNull(sessions.revokedAt)));
    }
  }

  /* ---------- the activity log (never edited or deleted) ---------- */

  async log(who: TeamWho, action: string, a: { businessId?: string | null; ownerUserId?: string | null; detail?: Record<string, unknown> | null; ip?: string | null }): Promise<void> {
    await this.db.insert(adminActions).values({
      actorUserId: who.userId,
      actorPhone: who.phone,
      action: action.slice(0, 120),
      businessId: a.businessId ?? null,
      ownerUserId: a.ownerUserId ?? null,
      detail: a.detail ?? null,
      ip: a.ip ?? null,
    });
  }

  async activity(who: TeamWho, opts: { actor?: string; before?: string; businessId?: string }) {
    const all = who.perms.includes('activity.all');
    const before = opts.before && !Number.isNaN(Date.parse(opts.before)) ? new Date(opts.before) : null;
    const rows = await this.db
      .select()
      .from(adminActions)
      .where(
        and(
          all ? (opts.actor ? eq(adminActions.actorPhone, opts.actor) : undefined) : eq(adminActions.actorUserId, who.userId),
          opts.businessId ? eq(adminActions.businessId, opts.businessId) : undefined,
          before ? lt(adminActions.at, before) : undefined,
        ),
      )
      .orderBy(desc(adminActions.at))
      .limit(200);
    return rows.map((r) => ({ ...r, actorPhone: who.fullPhones ? r.actorPhone : maskPhone(r.actorPhone), at: r.at.toISOString() }));
  }
}
