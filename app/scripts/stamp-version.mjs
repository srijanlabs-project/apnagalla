#!/usr/bin/env node
/**
 * Stamps the next version into app/version.json before each app build.
 *
 * The name is one row of digits, Y MM YY DD NN, with dots after the 1st, 4th and 8th digit:
 *   Y   year number: 2026 = 0, 2027 = 1, 2028 = 2 … (so a new year never looks like going back)
 *   MM  month, YY year, DD day of the build
 *   NN  build of the month, 01, 02 … (starts again at 01 when the month changes; 100+ just gets longer)
 * e.g. 9 Dec 2026, 1st build: 0 12 26 09 01 → 0.122.6090.1;  1 Jan 2027, 1st build: 1 01 27 01 01 → 1.012.7010.1
 *
 * Production (play / web APK) and UAT count their builds separately (`--uat`); the UAT APK adds "-uat".
 * Android also needs a plain number that only ever goes up (versionCode):
 *   code = 2040000000 + (year − 2026) × 1000000 + month × 10000 + NN
 * (above every code of the old MM.YY.DD.N names, 2030000000 + N, so phones update normally).
 * `release` (e.g. "R4") is set by hand when a release starts.
 *
 *   node scripts/stamp-version.mjs          next production build
 *   node scripts/stamp-version.mjs --uat    next UAT build
 *   node scripts/stamp-version.mjs --keep   only refresh the commit (same build)
 *   --date=YYYY-MM-DD and --dry: try the numbering for another day without writing anything
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'version.json');
const cur = JSON.parse(readFileSync(file, 'utf8'));
const flavor = arg('uat') ? 'uat' : 'prod';
const asked = arg('date')?.split('=')[1];
const now = asked ? new Date(`${asked}T12:00:00`) : new Date();
const year = now.getFullYear();
const month = now.getMonth() + 1;
const two = (n) => String(n).padStart(2, '0');
const monthKey = `${year}-${two(month)}`;

// Each flavor's own count for the month (version.json keeps both).
const counters = { ...(cur.counters ?? {}) };
const last = counters[flavor];
let seq = last?.month === monthKey ? last.seq : 0;
if (!arg('keep') || seq === 0) seq += 1;

const digits = `${year - 2026}${two(month)}${two(year % 100)}${two(now.getDate())}${two(seq)}`;
// --keep on the same build keeps its name (the day it was made), only the commit is new.
const same = arg('keep') && last?.month === monthKey && last.seq === seq;
const name = same ? last.name : [digits.slice(0, 1), digits.slice(1, 4), digits.slice(4, 8), digits.slice(8)].join('.');
const code = 2040000000 + (year - 2026) * 1000000 + month * 10000 + seq;
counters[flavor] = { month: monthKey, seq, name, code };

const git = (cmd) => {
  try {
    return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};
const commit = git('rev-parse --short HEAD');
// Uncommitted changes other than this file: the build isn't exactly that commit.
const dirty = git('status --porcelain').split('\n').filter((l) => l && !l.endsWith('version.json')).length > 0;
// The top-level fields are this build's (vite and gradle read them); counters keep both flavors' counts.
const next = { release: cur.release, flavor, name, code, commit: commit + (dirty ? '+' : ''), builtAt: now.toISOString(), counters };
if (!arg('dry')) writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
console.log(`ApnaGalla ${next.release} ${flavor === 'uat' ? `${name}-uat` : name} (code ${code}, ${next.commit})${arg('dry') ? ' [dry run]' : ''}`);
