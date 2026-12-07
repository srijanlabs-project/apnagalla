# Sanity tests (mandatory around every deploy)

Two checks, both run with Playwright in the installed Chrome at phone size (375 × 812).

## 1. Before deploying: `npm run sanity`

Taps through the critical shop flows on the phone version of the app, on this computer
(start the `api` and `app-as-phone` servers from `.claude/launch.json` first):

1. Log in with the test login (first run creates "Sanity Test Store")
2. Home: four quick buttons and the figures
3. Add an item
4. Add a customer
5. Counter sale, cash with change given back
6. "20 rice" in New sale (sell by amount; counted items are not offered)
7. Credit bill, then Received from the To collect list
8. Bill detail and its More menu
9. Return items → credit note draft
10. Estimate for a customer
11. New expense from Home
12. Cash book: formula help, day-end count
13. Reports: search, open Sales report
14. More: search; switch to Hindi and back
15. Counter keys (fast sale): first-time setup (pick the test item), item key, calculator line, Cash (then switched off)
16. Invoice Quick add: quantity 12, then a key adds the line (the invoice is not saved)
17. No screen threw an error anywhere above

The test login stays signed in between runs (kept in `e2e/.profile/`), because the server allows only
a few OTP codes per number per hour. Test number: `9000000001` (change with `E2E_PHONE`).

## 2. After deploying: `npm run sanity:prod`

Checks production: server and database up, the web app opens without errors, admin opens, signed-out
API calls are refused, and (with a test login) sign in → read the store → save and delete a customer →
live gift-voucher check.

Production signs in with real SMS codes, so the test-login part runs only on request: sign in once on
the app with the test number to receive a code, then run with `$env:E2E_PHONE` and `$env:E2E_OTP` set
for that run. Without them, the public checks still run.

Reports: `npx playwright show-report e2e-report` (screenshots and a trace for every failure).

## UAT: test before production

UAT is a second Railway environment (`uat`) with its own server, its own empty database and the address
https://invoiceserver-uat.up.railway.app. It deploys from the `uat` branch. Production deploys from `main`.
UAT has its own sign-in secret, real MSG91 OTP like production, and no Razorpay keys (online payment is off).

1. `npm run sanity` locally, then push the work to `uat`: `git push origin HEAD:uat`.
2. When Railway shows the UAT deploy done: `npm run sanity:uat` (the same checks as `sanity:prod`, on UAT).
3. UAT phone app: `npm run android:uat -w @invoice/app` builds
   `app/android/app/build/outputs/apk/uat/release/app-uat-release.apk`. It is "ApnaGalla UAT"
   (`in.apnagalla.app.uat`), installs next to the real app, and talks only to the UAT server
   (the build stops if `app/.env.uat` points anywhere else).
4. Tested on UAT → push the same commit to `main`, then `npm run sanity:prod`.

Gradle needs Java 21: if it cannot find one, set `$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"` first.
