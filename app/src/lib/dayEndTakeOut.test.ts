import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { ownerMoney } from './books';
import { cashDay, closeDay, closeDayTakingOut } from './cashbook';
import { db } from './db';
import { saveIncome, saveMoneyMove } from './money';
import { ensureBusinessRecords, type Actor } from './repo';

const owner: Actor = { businessId: 'b1', userId: 'u-owner', userName: 'Owner', role: 'owner' };
const D = '2026-11-20';
const NEXT = '2026-11-21';
const tick = () => new Promise((r) => setTimeout(r, 5));

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await ensureBusinessRecords('b1', 'Test Co');
  await saveIncome(owner, { id: 'i1', category: 'other', amount: 1_000_00, mode: 'cash', date: D, from: 'Sales' });
});

describe('Day-end: cash taken out of the counter', () => {
  it('cash put in the bank and taken home at closing: tomorrow opens with what is left', async () => {
    const day = await cashDay('b1', D);
    expect(day.expected).toBe(1_000_00);
    await closeDayTakingOut(owner, day, 1_000_00, { bank: 600_00, home: 100_00 });

    const closed = await cashDay('b1', D);
    expect(closed.close).toMatchObject({ counted: 300_00, expected: 300_00, difference: 0 });
    expect(closed.cashOut.map((l) => l.amount).sort()).toEqual([100_00, 600_00]);
    expect((await cashDay('b1', NEXT)).opening).toBe(300_00);
    // The deposit and the drawings are real entries (bank book and books).
    expect(await db.moneyMoves.where('businessId').equals('b1').count()).toBe(1);
    expect((await db.journals.toArray())[0]).toMatchObject({ kind: 'drawings' });
  });

  it('cannot take out more than was counted', async () => {
    await expect(closeDayTakingOut(owner, await cashDay('b1', D), 500_00, { bank: 600_00 })).rejects.toThrow();
  });

  it('a bank deposit or drawings entered after the day was closed still come off the next opening', async () => {
    await closeDay(owner, await cashDay('b1', D), 1_000_00);
    expect((await cashDay('b1', NEXT)).opening).toBe(1_000_00);
    await tick();
    await saveMoneyMove(owner, { kind: 'deposit', from: 'cash', to: null, amount: 400_00, date: D });
    await ownerMoney(owner, 'drawings', 50_00, 'cash', D);
    expect((await cashDay('b1', NEXT)).opening).toBe(550_00);
  });
});
