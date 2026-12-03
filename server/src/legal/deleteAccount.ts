/**
 * Public page at /delete-account: the link Google Play asks for, where someone can delete their
 * ApnaGalla account without the app. They confirm with a sign-in code sent to their number.
 */
export function deleteAccountPage(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Delete your ApnaGalla account</title>
<style>
:root{--g:#1f7a4d;--red:#b3261e;--ink:#17201b;--muted:#5b6660;--bg:#f6f7f5;--card:#fff;--line:#dce3de}
@media (prefers-color-scheme:dark){:root{--g:#4fb582;--red:#f2b8b5;--ink:#e8ede9;--muted:#a3ada7;--bg:#111513;--card:#181d1a;--line:#2c342f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI","Nirmala UI",sans-serif}
header{background:var(--g);color:#fff;padding:28px 20px}header div{max-width:620px;margin:0 auto}
h1{font-size:28px;margin:6px 0 0;line-height:1.2}header b{font-size:15px;opacity:.9}
main{max-width:620px;margin:0 auto;padding:20px 20px 64px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin:16px 0}
label{display:block;font-weight:600;margin:12px 0 6px}
input[type=tel],input[type=text]{width:100%;font:inherit;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)}
button{font:inherit;font-weight:600;border:0;border-radius:10px;padding:12px 18px;margin-top:14px;cursor:pointer;background:var(--g);color:#fff}
button.danger{background:var(--red);color:#fff}button:disabled{opacity:.5;cursor:default}
.msg{margin-top:10px;font-size:15px}.err{color:var(--red)}.muted{color:var(--muted);font-size:14px}
ul{padding-left:20px}a{color:var(--g)}[hidden]{display:none}
</style></head><body>
<header><div><b>ApnaGalla</b><h1>Delete your account</h1></div></header>
<main>
<div class="card">
<strong>What gets deleted</strong>
<ul>
<li>Every store you own, with all its bills, khata, customers, items, stock, staff and backups held by us.</li>
<li>Your place in stores where you are staff (that store keeps the bills you made).</li>
<li>Your sign-in and your name.</li>
</ul>
<p class="muted">We keep only the record of plan payments you made to ApnaGalla, which tax law requires us to keep. This cannot be undone, so download a backup first from the app: More → Backup and restore. In the app you can also do this from More → My account → Delete my account.</p>
</div>

<div class="card" id="step1">
<label for="phone">Your mobile number</label>
<input id="phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="98765 43210" maxlength="14">
<button id="send">Send code</button>
<div class="msg" id="m1"></div>
</div>

<div class="card" id="step2" hidden>
<label for="code">Code sent by SMS</label>
<input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6">
<label for="confirm">Type DELETE to confirm</label>
<input id="confirm" type="text" autocapitalize="characters">
<button id="del" class="danger" disabled>Delete my account</button>
<div class="msg" id="m2"></div>
</div>

<div class="card" id="done" hidden><strong>Your account has been deleted.</strong><p id="doneText" class="muted"></p></div>
</main>
<script>
const $ = (id) => document.getElementById(id);
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || 'Something went wrong. Please try again.');
  return j;
}
function say(el, text, bad) { el.textContent = text; el.className = 'msg' + (bad ? ' err' : ''); }
$('send').onclick = async () => {
  $('send').disabled = true;
  try {
    await post('/v1/auth/otp/request', { phone: $('phone').value });
    say($('m1'), 'Code sent. It is valid for 5 minutes.');
    $('step2').hidden = false; $('code').focus();
  } catch (e) { say($('m1'), e.message, true); }
  setTimeout(() => { $('send').disabled = false; }, 30000);
};
const ready = () => { $('del').disabled = !($('code').value.trim().length >= 4 && $('confirm').value.trim().toUpperCase() === 'DELETE'); };
$('code').oninput = ready; $('confirm').oninput = ready;
$('del').onclick = async () => {
  $('del').disabled = true;
  try {
    const r = await post('/v1/auth/delete-account', { phone: $('phone').value, code: $('code').value });
    $('step1').hidden = true; $('step2').hidden = true; $('done').hidden = false;
    $('doneText').textContent = r.storesDeleted ? 'Deleted ' + r.storesDeleted + (r.storesDeleted === 1 ? ' store' : ' stores') + ' and your sign-in.' : 'Your sign-in has been removed.';
  } catch (e) { say($('m2'), e.message, true); ready(); }
};
</script>
</body></html>`;
}
