import { createHash, randomBytes } from 'node:crypto';
import { formatPaise } from '@invoice/shared';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { DB } from '../db/client';
import { businesses, deviceTokens, memberships, notices } from '../db/schema';

/**
 * R16 notices without Firebase: the server keeps a short list of things worth telling a store
 * (online order, quote accepted, stock on the way, plan ending). Each installed phone app has a
 * read-only device key; Android checks GET /v1/notices about every 15 minutes in the background
 * and shows new ones as ordinary notifications. No Google service is involved.
 */
export type NoticeKind = 'order' | 'quote' | 'transfer' | 'plan' | 'ai';
type Lang = 'en' | 'hi';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

const TEXT: Record<Lang, Record<NoticeKind, (p: Record<string, string>) => { title: string; body: string }>> = {
  en: {
    order: (p) => ({ title: `New online order ${p.amount}`, body: `${p.name || 'A customer'} ordered ${p.items} items. Open ApnaGalla to accept it.` }),
    quote: (p) => ({ title: `Quote ${p.number} accepted`, body: `${p.name} accepted the quote online. Open it to make the bill.` }),
    transfer: (p) => ({ title: 'Stock on the way', body: `${p.lines} items sent from ${p.from}. Receive them when they arrive.` }),
    plan: (p) => ({ title: p.days === '0' ? 'Your plan ends today' : `Your plan ends in ${p.days} days`, body: 'Renew in More → Plan to keep billing on every phone.' }),
    ai: (p) =>
      p.what === 'paused'
        ? { title: 'AI paused for unusual use', body: 'AI use jumped on your account. Open More → AI credits to confirm it was you, or keep it paused.' }
        : p.what === 'expiring'
          ? { title: `${p.left} free AI credits end this month`, body: 'This month’s plan credits end on the last day. Use them before then.' }
          : { title: `Only ${p.left} AI credits left`, body: 'Recharge on the ApnaGalla website to keep scanning bills.' },
  },
  hi: {
    order: (p) => ({ title: `नया ऑनलाइन ऑर्डर ${p.amount}`, body: `${p.name || 'एक ग्राहक'} ने ${p.items} आइटम मंगाए हैं। मंज़ूर करने के लिए ApnaGalla खोलें।` }),
    quote: (p) => ({ title: `कोटेशन ${p.number} मंज़ूर`, body: `${p.name} ने कोटेशन ऑनलाइन मंज़ूर किया। बिल बनाने के लिए खोलें।` }),
    transfer: (p) => ({ title: 'माल रास्ते में है', body: `${p.from} से ${p.lines} आइटम भेजे गए हैं। पहुँचने पर Receive दबाएँ।` }),
    plan: (p) => ({ title: p.days === '0' ? 'आपका प्लान आज ख़त्म हो रहा है' : `आपका प्लान ${p.days} दिन में ख़त्म होगा`, body: 'हर फ़ोन पर बिलिंग चालू रखने के लिए More → Plan में रिन्यू करें।' }),
    ai: (p) =>
      p.what === 'paused'
        ? { title: 'असामान्य उपयोग के कारण AI रोका गया', body: 'आपके खाते में AI का उपयोग अचानक बढ़ा है। More → AI क्रेडिट में जाकर बताएँ कि यह आपने किया था, या इसे रुका रहने दें।' }
        : p.what === 'expiring'
          ? { title: `${p.left} मुफ़्त AI क्रेडिट इस महीने ख़त्म होंगे`, body: 'इस महीने के प्लान क्रेडिट आख़िरी दिन ख़त्म हो जाएँगे। उससे पहले इस्तेमाल करें।' }
          : { title: `सिर्फ़ ${p.left} AI क्रेडिट बचे हैं`, body: 'बिल स्कैन करते रहने के लिए ApnaGalla वेबसाइट पर रिचार्ज करें।' },
  },
};

export const noticeText = (lang: string, kind: NoticeKind, p: Record<string, string>) => TEXT[lang === 'hi' ? 'hi' : 'en'][kind](p);

/** Who hears it: owners only, or everyone in the store. */
const AUDIENCE: Record<NoticeKind, 'owners' | 'all'> = { order: 'all', quote: 'owners', transfer: 'all', plan: 'owners', ai: 'owners' };

export const money = (paise: number) => `₹${formatPaise(paise)}`;

export interface DeviceNotice {
  id: string;
  title: string;
  body: string;
  at: string;
}

export class NoticeService {
  constructor(
    private readonly db: DB,
    private readonly planLeft?: (businessId: string) => Promise<{ until: string | null; daysLeft: number | null; state: string }>,
  ) {}

  async registerDevice(userId: string, lang: string): Promise<string> {
    const token = `dv_${randomBytes(24).toString('base64url')}`;
    await this.db.insert(deviceTokens).values({ userId, tokenHash: hash(token), lang: lang.slice(0, 5) });
    return token;
  }

  async revokeDevice(token: string): Promise<void> {
    await this.db.update(deviceTokens).set({ revokedAt: new Date() }).where(eq(deviceTokens.tokenHash, hash(token)));
  }

  /** Keeps params, not text, so each phone reads it in its own language. One notice per (store, kind, ref). */
  async add(businessId: string, kind: NoticeKind, ref: string, params: Record<string, string>): Promise<void> {
    await this.db
      .insert(notices)
      .values({ businessId, kind, ref: ref.slice(0, 200), params, audience: AUDIENCE[kind] })
      .onConflictDoNothing();
  }

  /** New notices for a phone since `since` (never older than the device key or 3 days). Null = key not valid. */
  async forDevice(token: string, since: Date | null, now = new Date()): Promise<DeviceNotice[] | null> {
    if (!token.startsWith('dv_') || token.length > 80) return null;
    const [dev] = await this.db.select().from(deviceTokens).where(and(eq(deviceTokens.tokenHash, hash(token)), isNull(deviceTokens.revokedAt))).limit(1);
    if (!dev) return null;
    await this.db.update(deviceTokens).set({ lastSeenAt: now }).where(eq(deviceTokens.id, dev.id));
    const ms = await this.db
      .select({ businessId: memberships.businessId, role: memberships.role, name: businesses.name })
      .from(memberships)
      .innerJoin(businesses, eq(businesses.id, memberships.businessId))
      .where(and(eq(memberships.userId, dev.userId), isNull(memberships.removedAt), isNull(memberships.deactivatedAt)));
    if (!ms.length) return [];
    const floor = new Date(Math.max(dev.createdAt.getTime(), now.getTime() - 3 * 86_400_000, since?.getTime() ?? 0));
    const rows = await this.db
      .select()
      .from(notices)
      .where(and(inArray(notices.businessId, ms.map((m) => m.businessId)), gt(notices.createdAt, floor)))
      .orderBy(desc(notices.createdAt))
      .limit(30);
    const byId = new Map(ms.map((m) => [m.businessId, m]));
    const out: DeviceNotice[] = [];
    for (const r of rows) {
      const m = byId.get(r.businessId)!;
      if (r.audience === 'owners' && m.role !== 'owner') continue;
      const p = r.params;
      const t = noticeText(dev.lang, r.kind as NoticeKind, p);
      out.push({ id: r.id, title: ms.length > 1 ? `${m.name}: ${t.title}` : t.title, body: t.body, at: r.createdAt.toISOString() });
    }
    // Plan ending: worked out now, once per day-count (the phone remembers ids it has shown).
    if (this.planLeft) {
      for (const m of ms.filter((x) => x.role === 'owner')) {
        const s = await this.planLeft(m.businessId).catch(() => null);
        if (!s || !s.until || s.daysLeft == null || !['trial', 'active', 'grace'].includes(s.state) || ![7, 3, 1, 0].includes(s.daysLeft)) continue;
        const t = noticeText(dev.lang, 'plan', { days: String(s.daysLeft) });
        out.push({ id: `plan-${m.businessId}-${s.until}-${s.daysLeft}`, title: ms.length > 1 ? `${m.name}: ${t.title}` : t.title, body: t.body, at: now.toISOString() });
      }
    }
    return out;
  }
}
