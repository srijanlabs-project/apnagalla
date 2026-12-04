import { api } from '../../lib/api';
import type { AiBalance, AiCallDetail } from '../../lib/aiCredits';

/** R18 admin calls (team roles, sellers' AI use, credits, settings). Server: server/src/app.ts "R18 Admin". */
const call = api.raw;

export type TeamRole = 'owner' | 'admin' | 'support' | 'commercial' | 'sales' | 'operations' | 'viewer';
export interface AdminMe {
  userId: string;
  phone: string;
  name: string | null;
  roles: TeamRole[];
  perms: string[];
  partnerCode: string | null;
  fullPhones: boolean;
}
export interface SellerRow {
  businessId: string;
  name: string;
  city: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  planId: string;
  planEnds: string | null;
  partnerCode: string | null;
  billsThisMonth: number;
  lastActive: string | null;
  aiCalls: number;
  creditsUsed: number;
  creditsLeft: number | null;
  aiCostRs: number;
  aiRevenueRs: number;
  marginRs: number;
  aiStatus: 'active' | 'paused' | 'off';
  suspended: boolean;
  keepDeclined: boolean;
  staffTest: boolean;
}
export interface SellerTotals {
  enabled: boolean;
  aiCostTodayRs: number;
  aiCostMonthRs: number;
  aiCallsMonth: number;
  creditsUsedMonth: number;
  creditValueUsedRs: number;
  marginMonthRs: number;
  creditSalesMonthRs: number;
  creditSalesCount: number;
  advanceHeldRs: number;
  pausedNow: number;
  top: { ownerUserId: string; name: string | null; phone: string | null; credits: number; costRs: number }[];
}
export interface SellerDetail {
  store: { businessId: string; name: string; city: string | null; state: string | null; createdAt: string; suspended: boolean; suspendedReason: string | null };
  owner: { userId: string; name: string | null; phone: string | null } | null;
  stores: { businessId: string; name: string; planId: string; planEnds: string | null }[];
  people: { userId: string; name: string | null; phone: string | null; role: string; active: boolean }[];
  devices: { userId: string; device: string | null; client: string; appVersion: string | null; lastSeenAt: string }[];
  appUse: { billsThisMonth: number; billsLastMonth: number; billsTotal: number; items: number; customers: number; activeDays30: number };
  ai: {
    status: 'active' | 'paused' | 'off';
    paused: Record<string, unknown> | null;
    staffTest: boolean;
    balance: AiBalance | null;
    monthlyCredits: number;
    month: { credits: number; costRs: number; revenueRs: number; marginRs: number };
    daily: { day: string; feature: string; credits: number; costRs: number; calls: number }[];
  };
  calls: {
    id: string;
    at: string;
    name: string | null;
    role: string;
    feature: string;
    model: string | null;
    tokens: Record<string, number> | null;
    credits: number;
    costRs: number;
    result: string;
    requestId: string | null;
    device: string | null;
    platform: string | null;
    appVersion: string | null;
    ip: string | null;
    error: string | null;
    inputKept: boolean;
  }[];
  consents: { userId: string; name: string | null; version: number; pricePaise: number; keepInput: boolean; device: string | null; ip: string | null; at: string }[];
  ledger: { id: string; at: string; kind: string; pool: string; credits: number; addType: string | null; reason: string | null; actorName: string | null }[];
  requests: { id: string; credits: number; addType: string; reason: string; status: string; at: string }[];
  seesCalls: boolean;
  seesInputs: boolean;
}
export interface CreditRequest {
  id: string;
  ownerUserId: string;
  ownerName: string | null;
  credits: number;
  addType: string;
  reason: string;
  paymentRef: string | null;
  amountPaise: number | null;
  status: string;
  at: string;
}
export interface TeamMember {
  phone: string;
  name: string;
  roles: TeamRole[];
  partnerCode: string | null;
  active: boolean;
  owner: boolean;
  lastSeenAt: string | null;
}
export type AddType = 'fault_fix' | 'goodwill' | 'promotion' | 'support_testing' | 'paid_offline';

const q = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1]));
  return p.toString() ? `?${p}` : '';
};

export const adminApi = {
  me: () => call<AdminMe>('GET', '/v1/admin/me'),
  sellers: (search?: string) => call<{ sellers: SellerRow[]; totals: SellerTotals }>('GET', `/v1/admin/sellers${q({ q: search })}`),
  totals: () => call<SellerTotals>('GET', '/v1/admin/sellers-totals'),
  seller: (id: string) => call<SellerDetail>('GET', `/v1/admin/sellers/${id}`),
  call: (callId: string) => call<AiCallDetail & { costPaise: number; tokens: Record<string, number> | null }>('GET', `/v1/admin/ai/calls/${callId}`),
  aiStatus: (id: string, status: 'active' | 'paused' | 'off', reason: string) => call<SellerDetail>('POST', `/v1/admin/sellers/${id}/ai-status`, { status, reason }),
  staffTest: (id: string, staffTest: boolean) => call<SellerDetail>('POST', `/v1/admin/sellers/${id}/staff-test`, { staffTest }),
  addCredits: (id: string, b: { credits: number; addType: AddType; reason: string; paymentRef?: string | null; amountPaise?: number | null }) =>
    call<{ status: 'added' | 'waiting' }>('POST', `/v1/admin/sellers/${id}/credits`, b),
  requests: (status = 'waiting') => call<{ requests: CreditRequest[] }>('GET', `/v1/admin/credit-requests?status=${status}`),
  decide: (id: string, approve: boolean) => call<{ requests: CreditRequest[] }>('POST', `/v1/admin/credit-requests/${id}`, { approve }),
  added: (f: { actor?: string; type?: string; month?: string }) =>
    call<{ rows: { id: string; at: string; ownerName: string | null; store: string | null; credits: number; addType: string; reason: string | null; by: string | null }[] }>('GET', `/v1/admin/credits-added${q(f)}`),
  aiSettings: () => call<Record<string, unknown>>('GET', '/v1/admin/ai/settings'),
  saveAiSettings: (patch: Record<string, unknown>) => call<Record<string, unknown>>('PUT', '/v1/admin/ai/settings', patch),
  team: () => call<{ members: TeamMember[]; roles: TeamRole[] }>('GET', '/v1/admin/team'),
  saveMember: (m: { phone: string; name: string; roles: TeamRole[]; partnerCode?: string | null; active?: boolean }) => call<{ members: TeamMember[]; roles: TeamRole[] }>('POST', '/v1/admin/team', m),
  activity: (f: { actor?: string; before?: string; businessId?: string } = {}) =>
    call<{ rows: { id: string; actorPhone: string | null; action: string; businessId: string | null; detail: Record<string, unknown> | null; ip: string | null; at: string }[] }>('GET', `/v1/admin/activity${q(f)}`),
};

export const ADD_TYPE_LABEL: Record<AddType, string> = {
  fault_fix: 'Fault fix',
  goodwill: 'Goodwill',
  promotion: 'Promotion',
  support_testing: 'Support testing',
  paid_offline: 'Paid offline',
};
export const ROLE_LABEL: Record<TeamRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  support: 'Support',
  commercial: 'Commercial',
  sales: 'Sales',
  operations: 'Operations',
  viewer: 'Viewer',
};
export const rs = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const phoneText = (p: string | null) => p ?? '—';
