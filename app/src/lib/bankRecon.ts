import type { Cell } from './importer';
import { toISODate } from './aggregators';
import { bankBook, type BankLine } from './money';

/**
 * R15 R3: the bank's statement (CSV or Excel) matched with the bank book in the app.
 * Each statement line is matched to an app entry with the same amount (in or out) within 3 days;
 * what is left on either side is what needs a look: missing entries, bounced cheques, bank charges.
 */
export interface StatementLine {
  date: string;
  narration: string;
  /** + credit (money in), − debit (money out); paise. */
  amount: number;
}

export interface Recon {
  matched: { bank: StatementLine; app: BankLine }[];
  onlyInBank: StatementLine[];
  onlyInApp: BankLine[];
  bankNet: number;
  appNet: number;
}

const norm = (c: Cell | undefined) => String(c ?? '').trim().toLowerCase();
const money = (c: Cell | undefined): number => {
  if (typeof c === 'number') return Math.round(c * 100);
  const s = String(c ?? '').trim();
  const neg = /^-|dr$|\(.*\)/i.test(s);
  const n = Number(s.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) * (neg ? -1 : 1) : 0;
};

/** Finds the header row (date + debit/credit or amount) and reads every dated line. */
export function readStatement(rows: Cell[][]): StatementLine[] | { error: string } {
  const hi = rows.findIndex((r) => r.some((c) => norm(c).includes('date')) && r.some((c) => /debit|withdrawal|credit|deposit|amount/.test(norm(c))));
  if (hi < 0) return { error: 'No statement found: the file needs a Date column and Debit / Credit (or Amount) columns.' };
  const head = rows[hi]!.map(norm);
  const col = (re: RegExp, not?: RegExp) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
  const date = col(/date/, /value/) >= 0 ? col(/date/, /value/) : col(/date/);
  const narration = col(/narration|description|particulars|remarks|details/);
  const debit = col(/debit|withdrawal/);
  const credit = col(/credit|deposit/);
  const amount = col(/amount/);
  const drcr = col(/^(dr|cr|dr\/cr|cr\/dr|type)$/);
  const out: StatementLine[] = [];
  for (const r of rows.slice(hi + 1)) {
    const d = toISODate(r[date]);
    if (!d) continue;
    let amt = 0;
    if (debit >= 0 || credit >= 0) amt = Math.abs(money(r[credit])) - Math.abs(money(r[debit]));
    else if (amount >= 0) {
      amt = money(r[amount]);
      if (drcr >= 0 && /^d/.test(norm(r[drcr]))) amt = -Math.abs(amt);
    }
    if (!amt) continue;
    out.push({ date: d, narration: narration >= 0 ? String(r[narration] ?? '').trim().slice(0, 120) : '', amount: amt });
  }
  return out;
}

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Pure matcher: nearest date wins among same-amount entries, each used once. */
export function matchStatement(bank: StatementLine[], app: BankLine[]): Recon {
  const left = [...app];
  const matched: Recon['matched'] = [];
  const onlyInBank: StatementLine[] = [];
  for (const b of [...bank].sort((x, y) => x.date.localeCompare(y.date))) {
    let best = -1;
    for (let i = 0; i < left.length; i++) {
      const a = left[i]!;
      if (a.amount !== b.amount || days(a.date, b.date) > 3) continue;
      if (best < 0 || days(a.date, b.date) < days(left[best]!.date, b.date)) best = i;
    }
    if (best >= 0) matched.push({ bank: b, app: left.splice(best, 1)[0]! });
    else onlyInBank.push(b);
  }
  return { matched, onlyInBank, onlyInApp: left, bankNet: bank.reduce((a, b) => a + b.amount, 0), appNet: app.reduce((a, b) => a + b.amount, 0) };
}

export async function reconcile(businessId: string, accountId: string, lines: StatementLine[]): Promise<Recon | null> {
  if (!lines.length) return matchStatement([], []);
  const from = lines.reduce((m, l) => (l.date < m ? l.date : m), lines[0]!.date);
  const to = lines.reduce((m, l) => (l.date > m ? l.date : m), lines[0]!.date);
  const book = await bankBook(businessId, accountId, from, to);
  return book ? matchStatement(lines, book.lines) : null;
}
