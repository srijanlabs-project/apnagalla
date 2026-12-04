import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { credits, pausedText, registerAiHost, runAi, type AiAsk } from './aiCredits';

beforeAll(() => {
  if (typeof window === 'undefined') (globalThis as { window?: unknown }).window = new EventTarget();
});
afterEach(() => registerAiHost(null));

const terms = { version: 2, pricePerCreditPaise: 400, costPerCreditPaise: 200, monthly: { pro: 50, dukan: 10 }, keepDays: 30 };
const ok = { bill: 'read', ai: { charged: 1.5, balance: null } };

describe('R18 runAi on the phone', () => {
  it('passes a good answer straight through and tells the balance line to refresh', async () => {
    const seen = vi.fn();
    window.addEventListener('ai-credits-changed', seen);
    expect(await runAi('b1', async () => ok)).toBe(ok);
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener('ai-credits-changed', seen);
  });

  it('asks for consent, then tries again once', async () => {
    const asks: AiAsk[] = [];
    registerAiHost((a) => {
      asks.push(a);
      if (a.kind === 'consent') a.resolve(true);
    });
    const call = vi.fn().mockRejectedValueOnce(new ApiError(403, 'ai_consent', 'Accept', { terms })).mockResolvedValueOnce(ok);
    expect(await runAi('b1', call)).toBe(ok);
    expect(call).toHaveBeenCalledTimes(2);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ kind: 'consent', businessId: 'b1', terms });
  });

  it('stops quietly when consent is declined, and does not loop when the server asks twice', async () => {
    registerAiHost((a) => a.kind === 'consent' && a.resolve(false));
    const call = vi.fn().mockRejectedValue(new ApiError(403, 'ai_consent', 'Accept', { terms }));
    expect(await runAi('b1', call)).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);

    registerAiHost((a) => a.kind === 'consent' && a.resolve(true));
    const twice = vi.fn().mockRejectedValue(new ApiError(403, 'ai_consent', 'Please read and accept the AI charges to go on.', { terms }));
    await expect(runAi('b1', twice)).rejects.toThrow('Please read and accept');
    expect(twice).toHaveBeenCalledTimes(2);
  });

  it('shows the pause sheet or the out-of-credits note and returns null, so the screen falls back to typing', async () => {
    const asks: AiAsk[] = [];
    registerAiHost((a) => {
      asks.push(a);
      if (a.kind !== 'consent') a.resolve();
    });
    const paused = { rule: 'burst' as const, value: 11, limit: 10, at: '2026-12-04T10:00:00Z' };
    expect(await runAi('b1', () => Promise.reject(new ApiError(403, 'ai_paused', 'Paused', { paused })))).toBeNull();
    const balance = { free: 0, bonus: 0, paid: 0.5, total: 0.5 };
    expect(await runAi('b1', () => Promise.reject(new ApiError(402, 'ai_credits', 'Used up', { balance, need: 2 })))).toBeNull();
    expect(asks.map((a) => a.kind)).toEqual(['paused', 'credits']);
    expect(asks[0]).toMatchObject({ paused });
    expect(asks[1]).toMatchObject({ balance, need: 2 });
  });

  it('turns other AI refusals into plain messages and leaves other errors alone', async () => {
    registerAiHost(() => undefined);
    await expect(runAi('b1', () => Promise.reject(new ApiError(403, 'ai_off', 'x')))).rejects.toThrow('AI has been turned off for this account');
    await expect(runAi('b1', () => Promise.reject(new ApiError(429, 'ai_staff', 'x')))).rejects.toThrow('limit for today');
    await expect(runAi('b1', () => Promise.reject(new ApiError(403, 'ai_staff', 'x')))).rejects.toThrow('turned off AI for your login');
    const other = new ApiError(400, 'scan_failed', 'The bill could not be read');
    await expect(runAi('b1', () => Promise.reject(other))).rejects.toBe(other);
    const net = new TypeError('Failed to fetch');
    await expect(runAi('b1', () => Promise.reject(net))).rejects.toBe(net);
  });

  it('without the sheet host (not signed in yet), paused and out-of-credits still give a message', async () => {
    await expect(runAi('b1', () => Promise.reject(new ApiError(403, 'ai_paused', 'x', {})))).rejects.toThrow('AI is paused');
    await expect(runAi('b1', () => Promise.reject(new ApiError(402, 'ai_credits', 'x', {})))).rejects.toThrow('AI credits are used up');
  });

  it('shows halves the way a shopkeeper reads them', () => {
    expect([credits(0), credits(0.5), credits(1.5), credits(25), credits(-0.5), credits(-1.5)]).toEqual(['0', '½', '1½', '25', '-½', '-1½']);
    expect(pausedText(null)).toBe('');
    expect(pausedText({ rule: 'admin', reason: 'Checking a complaint', at: '' } as never)).toContain('Checking a complaint');
  });
});
