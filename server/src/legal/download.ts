/**
 * Public page at /download: the Android app as an APK file, for phones without the Play Store
 * (or shops that prefer it). The file itself is kept in our own database and served at /v1/app/apnagalla.apk.
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface ReleaseInfo {
  version: string;
  size: number;
  sha256: string;
  notes: string;
  createdAt: Date;
}

export function downloadPage(r: ReleaseInfo | null): string {
  const mb = r ? (r.size / 1_048_576).toFixed(1) : '';
  const date = r ? r.createdAt.toISOString().slice(0, 10).split('-').reverse().join('/') : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Download ApnaGalla for Android</title>
<style>
:root{--g:#1f7a4d;--ink:#17201b;--muted:#5b6660;--bg:#f6f7f5;--card:#fff;--line:#dce3de}
@media (prefers-color-scheme:dark){:root{--g:#4fb582;--ink:#e8ede9;--muted:#a3ada7;--bg:#111513;--card:#181d1a;--line:#2c342f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI","Nirmala UI",sans-serif}
header{background:var(--g);color:#fff;padding:28px 20px}header div{max-width:620px;margin:0 auto}
h1{font-size:28px;margin:6px 0 0;line-height:1.2}header .home{font-size:15px;font-weight:700;color:#fff;opacity:.9;text-decoration:none}
main{max-width:620px;margin:0 auto;padding:20px 20px 64px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin:16px 0}
.btn{display:block;text-align:center;font-weight:700;font-size:18px;border-radius:12px;padding:16px;background:var(--g);color:#fff;text-decoration:none}
.muted{color:var(--muted);font-size:14px}ol{padding-left:22px}a{color:var(--g)}code{font-size:12px;word-break:break-all}
</style></head><body>
<header><div><a class="home" href="/">← ApnaGalla</a><h1>Download for Android</h1></div></header>
<main>
${
  r
    ? `<div class="card">
<a class="btn" href="/v1/app/apnagalla.apk" download>Download ApnaGalla ${esc(r.version)}</a>
<p class="muted">Version ${esc(r.version)} · ${mb} MB · ${date}${r.notes ? `<br>${esc(r.notes)}` : ''}</p>
</div>`
    : `<div class="card"><strong>The download will be here soon.</strong><p class="muted">Until then, use ApnaGalla in your phone's browser at <a href="/app">apnagalla.srijanlabs.in/app</a>.</p></div>`
}
<div class="card">
<strong>How to install / कैसे इंस्टॉल करें</strong>
<ol>
<li>Tap Download. When the phone asks, tap <b>Download anyway</b>. / Download दबाएँ, पूछे तो <b>Download anyway</b>।</li>
<li>Open the downloaded file. / डाउनलोड हुई फ़ाइल खोलें।</li>
<li>If the phone says "install unknown apps", tap <b>Settings</b>, allow it for your browser, and go back. / "Unknown apps" पूछे तो <b>Settings</b> में अनुमति दें और वापस आएँ।</li>
<li>Tap <b>Install</b>, then <b>Open</b>. Log in with your mobile number. / <b>Install</b> फिर <b>Open</b> दबाएँ, मोबाइल नंबर से लॉग इन करें।</li>
</ol>
<p class="muted">Works on Android 7 and newer, also on phones without Google Play. To update, download again from this page; your data stays.</p>
</div>
${r ? `<p class="muted">SHA-256: <code>${esc(r.sha256)}</code></p>` : ''}
<p class="muted"><a href="/">ApnaGalla home</a> · <a href="/privacy">Privacy</a></p>
</main></body></html>`;
}
