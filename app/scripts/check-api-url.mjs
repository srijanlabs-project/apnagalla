/**
 * Stops an Android build that would talk to localhost: on a phone that is the phone itself, so the
 * app could not reach the server ("can't reach the server" at sign-in).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'dist', 'assets');
const code = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
const url = code.match(/https:\/\/[a-z0-9.-]+\.(?:railway\.app|srijanlabs\.in)/)?.[0];
if (!url) {
  console.error('The Android build has no server address (it would use localhost). Set VITE_API_URL in app/.env.android.');
  process.exit(1);
}
// `uat` builds must talk to the UAT server; release builds must never.
const uat = process.argv.includes('uat');
if (uat !== url.includes('-uat.')) {
  console.error(uat ? `The UAT build would talk to ${url}, not the UAT server. Check app/.env.uat.` : `The release build would talk to the UAT server (${url}). Check app/.env.android.`);
  process.exit(1);
}
console.log(`Android build talks to ${url}`);
