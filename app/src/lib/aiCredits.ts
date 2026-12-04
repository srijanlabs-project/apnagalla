import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from './api';
import { t } from './i18n';

/**
 * R18 AI credits on the phone. Every AI call (bill scan, product photo, voice, message order) goes
 * through runAi(): it asks for consent when the server needs it and then retries once, opens the
 * pause sheet when AI is paused, and tells the store when credits are used up. The balance shown on
 * AI buttons refreshes after each call.
 */
export interface AiBalance {
  free: number;
  bonus: number;
  paid: number;
  total: number;
  freeMonth: string;
}
export interface AiUse {
  charged: number;
  balance: AiBalance | null;
}
export interface AiTerms {
  version: number;
  pricePerCreditPaise: number;
  costPerCreditPaise: number;
  monthly: { pro: number; dukan: number };
  keepDays: number;
}
export interface AiPaused {
  rule: 'hour' | 'usual' | 'burst' | 'admin';
  value?: number;
  limit?: number;
  at: string;
  reason?: string;
}
export interface AiSummary {
  enabled: boolean;
  status: 'active' | 'paused' | 'off';
  paused: AiPaused | null;
  balance: AiBalance;
  monthlyCredits: number;
  usedThisMonth: { credits: number; calls: number };
  consent: { at: string; keepInput: boolean } | null;
  terms: AiTerms;
  lowBalance: number;
  isOwner: boolean;
  staff: { userId: string; name: string | null; phone: string; off: boolean; dailyCredits: number | null }[];
  packs: number[];
  minPack: number;
  staffTest: boolean;
}
export interface AiCallRow {
  id: string;
  at: string;
  feature: AiFeature;
  result: 'charged' | 'free' | 'failed' | 'refused';
  credits: number;
  businessId: string;
  store: string | null;
  userId: string;
  name: string | null;
  device: string | null;
  requestId: string | null;
  inputKept: boolean;
}
export interface AiMove {
  id: string;
  at: string;
  kind: 'grant' | 'expire' | 'welcome' | 'purchase' | 'add' | 'resume';
  pool: string;
  credits: number;
  addType: string | null;
  reason: string | null;
}
export interface AiHistory {
  calls: AiCallRow[];
  moves: AiMove[];
}
export interface AiCallDetail extends AiCallRow {
  model: string | null;
  output: unknown;
  ip: string | null;
  platform: string | null;
  appVersion: string | null;
  input: { mediaType: string | null; base64: string | null; text: string | null; expiresAt: string } | null;
}
export type AiFeature = 'bill_scan' | 'sale_scan' | 'product' | 'order' | 'voice';

export const FEATURE_LABEL: Record<AiFeature, () => string> = {
  bill_scan: () => t('Bill scan'),
  sale_scan: () => t('Paper bill'),
  product: () => t('Product photo'),
  order: () => t('Message order'),
  voice: () => t('Voice'),
};
/** What a use usually costs, shown on AI buttons. */
export const FEATURE_ABOUT: Record<AiFeature, () => string> = {
  bill_scan: () => t('about 1–2 credits'),
  sale_scan: () => t('about 1–2 credits'),
  product: () => t('about ½–1 credit'),
  order: () => t('about ½ credit'),
  voice: () => t('about ½ credit'),
};

/** 1.5 → "1½", 0.5 → "½" */
export const credits = (n: number) => {
  const whole = Math.trunc(n);
  const half = Math.abs(n - whole) >= 0.5;
  if (!half) return String(whole);
  return whole === 0 ? (n < 0 ? '-½' : '½') : `${whole}½`;
};

/* ---------- the host (consent and pause sheets live in <AiHost/>) ---------- */

export type AiAsk =
  | { kind: 'consent'; businessId: string; terms: AiTerms; resolve: (ok: boolean) => void }
  | { kind: 'paused'; businessId: string; paused: AiPaused | null; resolve: () => void }
  | { kind: 'credits'; businessId: string; balance: AiBalance | null; need: number | null; resolve: () => void };
let host: ((a: AiAsk) => void) | null = null;
export function registerAiHost(fn: ((a: AiAsk) => void) | null) {
  host = fn;
}

const CHANGED = 'ai-credits-changed';
export const aiChanged = () => window.dispatchEvent(new Event(CHANGED));

/** Message for an AI refusal the screens show as a toast. */
function aiMessage(e: ApiError): string {
  switch (e.code) {
    case 'ai_off':
      return t('AI has been turned off for this account. Please contact ApnaGalla.');
    case 'ai_staff':
      return e.status === 429 ? t('Your AI limit for today is used up. Ask the owner.') : t('The owner has turned off AI for your login.');
    case 'ai_paused':
      return t('AI is paused. Ask the owner to confirm.');
    case 'ai_credits':
      return t('AI credits are used up. Type it in by hand, or recharge on the ApnaGalla website.');
    default:
      return e.message;
  }
}

/**
 * Runs an AI call with the credit checks. Returns null when the person cancelled (said "Not now" to
 * consent, or AI is paused / out of credits and a sheet was shown). Other errors are thrown as usual.
 */
export async function runAi<T extends { ai?: AiUse }>(businessId: string, call: () => Promise<T>, retried = false): Promise<T | null> {
  try {
    const r = await call();
    aiChanged();
    return r;
  } catch (e) {
    if (!(e instanceof ApiError) || !e.code.startsWith('ai_')) throw e;
    aiChanged();
    if (e.code === 'ai_consent' && !retried && host) {
      const terms = e.data.terms as AiTerms;
      const ok = await new Promise<boolean>((resolve) => host!({ kind: 'consent', businessId, terms, resolve }));
      if (!ok) return null;
      return runAi(businessId, call, true);
    }
    if (e.code === 'ai_paused' && host) {
      await new Promise<void>((resolve) => host!({ kind: 'paused', businessId, paused: (e.data.paused as AiPaused) ?? null, resolve }));
      return null;
    }
    if (e.code === 'ai_credits' && host) {
      await new Promise<void>((resolve) => host!({ kind: 'credits', businessId, balance: (e.data.balance as AiBalance) ?? null, need: typeof e.data.need === 'number' ? e.data.need : null, resolve }));
      return null;
    }
    throw new Error(aiMessage(e));
  }
}

/** The account's AI credits for this store, refreshed after every AI call. null until loaded or offline. */
let last: { businessId: string; at: number; value: AiSummary } | null = null;
export function useAiSummary(businessId: string): [AiSummary | null, () => void] {
  const [v, setV] = useState<AiSummary | null>(last?.businessId === businessId ? last.value : null);
  const load = useCallback(() => {
    void api
      .aiSummary(businessId)
      .then((s) => {
        last = { businessId, at: Date.now(), value: s };
        setV(s);
      })
      .catch(() => undefined);
  }, [businessId]);
  useEffect(() => {
    if (!last || last.businessId !== businessId || Date.now() - last.at > 60_000) load();
    const on = () => load();
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, [businessId, load]);
  return [v, load];
}

/** Why AI was paused, in words. */
const RULE_TEXT: Record<AiPaused['rule'], (p: AiPaused) => string> = {
  hour: (p) => t('{n} credits used in the last hour (limit {limit}).', { n: credits(p.value ?? 0), limit: String(p.limit ?? '') }),
  usual: (p) => t('{n} credits used today, far above the usual (about {limit}).', { n: credits(p.value ?? 0), limit: String(p.limit ?? '') }),
  burst: (p) => t('{n} AI uses within a few minutes.', { n: String(p.value ?? '') }),
  admin: (p) => (p.reason ? t('Paused by ApnaGalla: {reason}', { reason: p.reason }) : t('Paused by ApnaGalla.')),
};
export const pausedText = (p: AiPaused | null) => (p ? RULE_TEXT[p.rule]?.(p) ?? '' : '');
