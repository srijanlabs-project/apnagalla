# AI credits: design for review

Status: **approved by the owner on 4 Dec 2026** (release R18). **Built** (not deployed yet); see PLAN.md → R18.

AI features today: bill scan (purchase and sale), product photo, WhatsApp order message, voice billing. All of them call Claude from the server (`server/src/scan/billScanner.ts`). Today they are free, limited only by bill scans a day per plan (not enforced yet) and 60 message reads an hour per person.

This release makes AI a paid, metered service that cannot cost ApnaGalla more than it earns, and that keeps proof of every use.

---

## 1. Decisions (from the owner)

| # | Decision |
|---|---|
| 1 | Credits are charged by the **actual AI cost of each call**: ₹2 of cost = 1 credit (₹1 = ½ credit, ₹4 = 2 credits). |
| 2 | Sellers buy credits at **₹4 per credit + 18% GST** (₹4.72). |
| 3 | Free credits every month, **unused ones expire at month end**: Dukan Pro 50, Dukan 10. Free plan: 5 credits once. Credits belong to the **owner's account**, shared by all their stores (not per store). An account with two Dukan Pro packages gets 50 for each (100). |
| 3a | An owner with more stores than the plan covers buys **one more package** (another Dukan Pro covers 3 more stores) or upgrades; see section 7a. |
| 4 | Recharged (paid) credits never expire. Free monthly credits are used first. |
| 5 | The cost is worked out **right after each call** from the tokens Claude reports, at a fixed $→₹ rate set in Admin. The owner handles the bank's conversion. |
| 6 | **Spike pause**: AI stops for that seller at once on unusual use; the owner confirms in the app to resume. |
| 7 | **Proof** of every call is kept: who, device, time, IP, Anthropic's request id, what was sent, what it produced. |
| 8 | **Consent** is asked from each login at its 3rd AI use or after more than 4 credits, whichever is first. |
| 9 | Keeping what was sent to AI for **30 days** is a separate, optional consent. If declined, complaints about AI use are not considered. |
| 10 | Admin gets a **dashboard per seller**: app use and AI use. |
| 11 | Plan prices (12 months, before GST): Dukan ₹2,000 → **₹3,000**, Dukan Pro ₹2,500 → **₹4,500**. The owner sets these in Admin → Billing (no code). |

---

## 2. How credits are worked out

After each successful AI call the server reads `usage` from Claude's response (input, output and cached tokens, per model when a fallback model ran) and works out:

```
cost $  = tokens × that model's price per token        (price table kept in the server, editable in Admin)
cost ₹  = cost $ × the $→₹ rate                         (Admin setting, e.g. 88)
credits = cost ₹ ÷ ₹ per credit of cost (2), rounded UP to the next ½
```

Examples on Sonnet 5.5 (estimates):

| Call | Cost ₹ | Credits | Seller pays (₹4.72 each) |
|---|---|---|---|
| Short printed bill scan | ₹1.80 | 1 | ₹4.72 |
| Long bill (30 lines) | ₹3.60 | 2 | ₹9.44 |
| Product photo | ₹0.85 | ½ | ₹2.36 |
| Voice or WhatsApp order | ₹0.60 | ½ | ₹2.36 |

Rules:
- **Failed calls cost 0 credits**: the AI could not read it, it declined, timed out, or the server errored. Only a successful read is charged.
- A charged read stays charged even if the seller does not save the draft (the AI work was done). The button says so beforehand.
- The smallest charge is ½ credit.
- **Before a call** the server checks the seller has at least the usual maximum for that action: 2 credits for a bill scan, 1 for the others. If a call ends up costing more than the balance, the balance stops at 0 and ApnaGalla absorbs the difference. A seller never owes.
- Which credits are used: this month's free credits first, then paid credits (oldest first).

Settings in Admin (with these defaults): ₹ of cost per credit **2**, selling price per credit **₹4**, $→₹ rate **88**, model prices per million tokens, monthly free credits per plan, the minimum balance per action.

---

## 3. Seller screens (app)

### 3.1 Credits on every AI button
Bill scan, product photo, voice and "order from message" show a small line: **"AI · about 1–2 credits · 37 left"**.
- Balance at 10 or less: the line turns amber, "Low on AI credits · Recharge".
- Balance too low for this action: the button opens the recharge screen instead. Typing by hand always works.
- AI paused (spike): the button shows "AI paused · Confirm it was you" and opens the confirmation (3.4).

### 3.2 More → AI credits
- **Balance**: "This month's free: 32 of 50 (ends 31 Dec) · Bought: 120 · Total 152".
- **Recharge (web only)**: on the web app (apnagalla.srijanlabs.in/app). The Android app shows the balance and history but **no buy button, prices or payment link** (Google Play rules on selling digital items outside Play billing). Packs of 25 (₹100 + GST = ₹118), 50 (₹200 + GST = ₹236), 125 (₹500 + GST = ₹590), and "Other amount". Paid by the same flow as plans (Razorpay link when set up, otherwise the ApnaGalla UPI QR with admin approval). Each recharge gets a GST invoice, like plan payments.
- **History**: every AI use, newest first: "Today 11:42 · Bill scan · Ramesh (staff) · 1½ credits", with the photo (if kept) and a link to the bill it filled. Plus recharges, monthly free credits, expiries and any credits given back.
- **Settings**: the 30-day keeping choice (on/off, with the warning when turned off); owner only: turn AI off for a staff login, or a daily credit limit per staff login.

Owners see the whole store's history; staff see only their own uses.

### 3.3 Consent screen
Shown to **each login** before its 3rd AI use, or before a use that takes it past 4 credits, whichever comes first. The AI call waits for the answer. In the app's language (English and Hindi first).

> **AI features use credits** *(needed to use AI)*
> Bill scan, product photo, voice and WhatsApp orders use AI credits, by the actual work done (about 1–2 credits for a bill scan). 1 credit = ₹4 + GST. Your plan includes free credits each month; credits you buy never expire. Credits are used only when the AI succeeds. Every use, with who used it, is in More → AI credits → History. Unusual use pauses AI until the owner confirms.
>
> **Keep what I send to AI for 30 days** *(optional, ticked)*
> We keep the bill photo or message sent to AI for 30 days so any question about a charge can be checked. Deleted after 30 days.
>
> **[I agree, continue]**  [Not now]

Unticking the second part shows: "Without these records, any complaint about AI use or charges **will not be considered**. You can turn this back on in More → AI credits." [Continue without keeping] [Keep for 30 days]

"Not now" cancels this call; nothing is charged.

Asked again when: the price per credit changes, the wording changes (new version), or the plan's free credits change.

The first uses before consent (at most 2 uses or 4 credits) always come out of free credits, and the first use shows a one-line notice "This uses AI credits · Learn more", so no paid credit is ever used without consent.

### 3.4 Spike pause and confirmation
When the spike guard trips (section 5), AI is paused for that store. Everything else keeps working.
- Owners get a **notice** (the R16 phone notices, so it can reach the phone up to about 15 minutes later; it shows at once when the app is open): "Unusual AI use in Sharma Store: 34 credits in the last hour, mostly by Ramesh. AI is paused. Was this you?"
- Opening it, or tapping a paused AI button as owner, shows the uses that tripped it (time, who, what) and two choices:
  - **"Yes, it was us"**: AI resumes at once. The same rule will not pause this store again for the rest of the day; the others still apply.
  - **"No, keep it paused"**: stays paused; suggests checking staff logins (More → Staff) and contacting support.
- Staff see "AI is paused. Ask the owner to confirm." and cannot resume it.

---

## 4. Admin screens (web)

### 4.1 Admin → Sellers
A list of every store, sortable and searchable:

| Store / owner | Plan (ends) | Bills this month | Last active | AI credits used this month | Left | AI cost ₹ | AI revenue ₹ | Margin | Status |

Status: Active, AI paused (since), AI off (by admin), Declined keeping AI input.
Totals at the top: AI cost today and this month, credit sales, margin, stores paused now, top 10 AI users.

### 4.2 Admin → Sellers → a store
- **App use**: stores of this owner, staff logins, bills and invoices (this month, last month, total), items, customers, active days (last 30), phones (Android/web, app version, last seen).
- **AI use**: a daily chart of credits by feature; this month's cost, revenue and margin.
- **AI calls**: every call with time, login, device, IP, feature, model, tokens, ₹ cost, credits, Anthropic request id, result (charged / failed / refused), the photo or text when kept (30 days), and a link to what it produced.
- **Consents**: who accepted which wording version, when, on which phone; the 30-day keeping choice and every change to it.
- **Credits**: balance, monthly grants, purchases with invoices, expiries, credits given back.
- **Actions**: pause or resume AI, **add credits** (section 4.4), turn AI off for this store.

### 4.4 Credits added by ApnaGalla
Admin can add credits to any seller's account: as goodwill, to fix a fault, as a sales offer, or for a payment received outside the app (cash, bank transfer). Each one asks for: number of credits, type (**fault fix**, **goodwill**, **promotion**, **support testing** (credits used while Support tested on the seller's account; up to 10, once per seller), **paid offline** with the payment reference and amount), and a reason. It is written to the credit ledger with **who added it, when, why and the type**, shown in the seller's history as "Added by ApnaGalla", and listed in Admin → Credits added (filter by team member, type, month). "Paid offline" also makes the GST invoice. Limits per role are in section 7c.

### 4.3 Admin → AI settings
₹ per credit, $→₹ rate, model prices, monthly free credits per plan, free credits for Free (once), pack sizes, minimum balance per action, spike limits (section 5), keeping period (30 days).

---

## 5. Spike guard

Checked by the server **before every AI call** (so a pause is immediate). Defaults, editable in Admin:

| Rule | Trips when |
|---|---|
| Hourly | more than **30 credits in 1 hour** |
| Against usual | more than **3× the store's usual daily use** today (usual = average of the last 14 days), and at least **20 credits** |
| Burst | more than **10 AI calls in 5 minutes** |

On a trip: the call is refused with "AI paused for unusual use; the owner can confirm in the app", the store's AI status becomes paused, owners get the notice, the event is logged with the numbers, and Admin's list shows it. Only an owner's "Yes, it was us" or an admin can resume it.

---

## 6. Proof and data kept

For every AI call (charged or not):

| Kept | How long |
|---|---|
| Store, login, role, device id, platform, app version, IP, time | as long as the account (billing record) |
| Feature, model, tokens, ₹ cost, credits, result, Anthropic request id | as long as the account |
| What it produced (the draft lines), the id of the bill/item it became if saved | as long as the account |
| The photo or text sent (small JPEG, ~100 KB) | **30 days**, only if the store agreed; then deleted automatically |

Photos and text are stored in ApnaGalla's database (table ai_inputs, about 100 KB a photo), only when the login agreed. The server deletes them hourly once they pass 30 days.

Disputes: Admin opens the store, filters the calls by date, and can share the list. Real faults (double charge, a failed call that was charged) are fixed with "Give credits back", with a reason. Stores that declined keeping are shown as such, and their complaints about AI use are not considered, as agreed.

Privacy policy gets a paragraph on AI: what is sent to Anthropic, the optional 30-day keeping, deletion. (Also still needed: `APNAGALLA_SUPPORT_EMAIL` and `APNAGALLA_GRIEVANCE_OFFICER` on Railway.)

---

## 7. Server changes (summary)

New tables:
- `ai_wallets`: one per **owner account** (shared by all the owner's stores): free credits this month and their month, paid credits, AI status (active / paused / off), paused reason and time.
- `ai_ledger`: every credit movement: monthly grant, expiry, purchase, use, give-back (half-credits stored as integers ×2).
- `ai_calls`: one row per AI call with everything in section 6; the kept photo or text is in `ai_inputs`.
- `ai_consents`: login, store, wording version, price shown, keep-input choice, device, time.
- AI settings: kept with the plans in the database, edited from Admin.

Changes:
- `billScanner.ts`: return the token usage (and per-model usage when a fallback ran) with each result.
- The four AI routes: consent check → status check → spike check → balance check → call → work out cost → write `ai_calls` and `ai_ledger` in one transaction → return the result with "credits used, credits left".
- Voice and message reading are metered like the rest (today they are not).
- Recharge: the plan payment flow gets a "credits" kind; a paid recharge adds paid credits and gets a GST invoice.
- Monthly: on the 1st (India time), expire last month's free credits and grant this month's, per account: 50 for each active Dukan Pro package, 10 for each Dukan.
- `PLANS_ENFORCED` stays as it is for plan limits; credits work independently and start on a date set in Admin (so every store gets its first free credits on that day).

---

## 7a. More stores than the plan covers

**Today's code:** each store has its own subscription. A Dukan Pro paid on one store also covers the owner's next 2 stores (3 in all). A 4th store is not covered; its Plan screen offers Dukan and Dukan Pro, and buying Dukan Pro **on that store** already covers it and the owner's next 2 uncovered stores. So "one more package in the same account" works today, but:
- nothing tells the owner that's what happens ("this covers stores 4–6"),
- there is no account view of what they have ("Dukan Pro ×2 · 6 stores covered · 4 used"),
- each package has its own end date, shown only on the store it was paid on,
- R14's "Extra store" plan (one store with Pro features) exists but is off and unpriced; it overlaps with buying another package.

**To build:**
1. **More → Plan shows the account**, not just this store: each package the owner has (plan, stores it covers, ends on), stores used of stores covered, and AI credits for the account.
2. **A new store past the covered number** opens "Your Dukan Pro covers 3 stores and you have 3. To add Store 4: **buy another Dukan Pro** (covers 3 more stores, +50 AI credits a month) or **upgrade**." Then the normal payment.
3. **Upgrade** means Dukan → Dukan Pro on the account (already supported: the unused days come off the price). There is no plan above Dukan Pro, so beyond that it is another package.
4. **Renewal**: each package renews on its own date; the account view lists them so none lapses unnoticed. A package that ends stops covering its stores and its 50 credits stop from the next month (credits already given this month stay until month end).
5. "Extra store" stays off (another full package is simpler), unless the owner prices it in Admin.

---

## 7b. Other points (owner's answers, 4 Dec 2026)

| Point | Rule |
|---|---|
| Purchases | Credits and plans are bought **on the web** only (see 3.2). |
| Refunds | Bought credits are not refundable or transferable; ApnaGalla can add credits back for real faults (4.4). |
| Account deleted (R12) | The account is removed from the app and **soft-deleted** in the database; remaining credits are lost; records stay for disputes and GST. |
| Store moved to another owner | Treated as **store closed** for the old owner; its past AI use stays on the old account. |
| Co-owners | Any owner of the account can recharge and confirm a spike pause. |
| Upgrade mid-month (Dukan → Pro) | The extra 40 credits are added at once. |
| Plan ends mid-month | This month's free credits stay until month end; bought credits stay. |
| Sample / demo shop | AI uses credits like any other store. |
| ApnaGalla's own testing | (a) When Support tests on a **seller's** account and uses their credits, Support gives them back with the type **support testing**: up to **10 credits, once per seller**. (b) ApnaGalla's own "staff test" accounts get free AI, kept out of revenue totals. |
| Anthropic busy or down | Nothing charged; "Try again in a minute". |
| Reminders | Notice on the 25th about free credits ending; notice below 10 credits. |
| UPI payment pending | Credits added only when approved or confirmed. |
| GST invoice | With the seller's GSTIN when they have one. |
| Accounts | Unused bought credits shown in Admin as money received in advance. |
| Terms of service | New AI credits section (no refunds, 30-day keeping, disputes within 7 days, unusual-use pause). |
| Google Play | Handled by keeping all purchases on the web (3.2). |

---

## 7c. ApnaGalla team: users and roles in Admin

**Today:** Admin has one level. Anyone whose mobile number is in `ADMIN_PHONES` (Railway) can do everything, on the web only. There are no roles and no way to add team members from the app.

**To build:**
- **Admin → Team**: add a team member by mobile number and name, give one or more roles, turn them off, see when they last signed in. They sign in with OTP like sellers, web only.
- The numbers in `ADMIN_PHONES` become **Owners** (the top role) and can't be removed from the app, so the platform can never be locked out.
- **Every admin action is logged**: who, what, which seller, before → after, time, IP. Admin → Activity shows it, filterable by team member. Nobody can edit or delete this log.
- Sign-in sessions for team members end after 12 hours; a turned-off member is signed out at once.
- Phone numbers are shown in full only to roles that need them (Support, Admin, Owner); others see 98•••••113.

### Roles

| Role | Who | What they do |
|---|---|---|
| **Owner** | You | Everything, including team, roles and platform settings. |
| **Admin** | Trusted manager | Everything except managing Owners. Adds/removes team members (not Owners). |
| **Support** | Helpdesk | Looks up sellers, sees their usage, AI history and errors, helps them; fixes faults with small credit give-backs; resumes a spike pause after talking to the owner. |
| **Commercial** | Finance and billing | Plans and prices, coupons, payment approvals, GST invoices, credit sales, revenue and margin reports, larger credit adjustments. |
| **Sales** | Field and partner sales | Sees sellers' plan and activity (not their data), creates stores for new sellers, gives promotion credits and trial days within limits, partner codes. |
| **Operations** | Product operations | App releases (APK), product list and aliases, client errors, notices, AI settings and spike limits, platform health. |
| **Viewer** | Accountant, investor | Read-only reports: revenue, credits, usage. No seller details beyond names. |

### What each role can do

| Activity | Owner | Admin | Support | Commercial | Sales | Operations | Viewer |
|---|---|---|---|---|---|---|---|
| Sellers list and dashboard | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | totals only |
| Seller's full phone number, email | ✓ | ✓ | ✓ | ✓ | masked | masked | – |
| Seller's AI call history | ✓ | ✓ | ✓ | ✓ | – | ✓ | – |
| Photos / text kept for 30 days | ✓ | ✓ | ✓ | – | – | – | – |
| Seller's audit trail, devices, errors | ✓ | ✓ | ✓ | – | – | ✓ | – |
| Resume a spike pause / pause AI | ✓ | ✓ | ✓ | – | – | ✓ | – |
| Suspend / reactivate a store | ✓ | ✓ | – | ✓ | – | – | – |
| Create a store for a seller | ✓ | ✓ | ✓ | – | ✓ | – | – |
| Add credits: fault fix | ✓ | ✓ | up to 20 | up to 200 | – | – | – |
| Add credits: goodwill | ✓ | ✓ | up to 10 | up to 200 | – | – | – |
| Add credits: promotion | ✓ | ✓ | – | up to 200 | up to 25, once per seller | – | – |
| Add credits: support testing (≤10, once per seller) | ✓ | ✓ | ✓ | – | – | – | – |
| Add credits: paid offline | ✓ | ✓ | – | ✓ | – | – | – |
| Give a plan / extra days to a store | ✓ | ✓ | – | ✓ | trial days up to 14 | – | – |
| Approve UPI payments | ✓ | ✓ | – | ✓ | – | – | – |
| Plans and prices | ✓ | ✓ | – | ✓ | – | – | – |
| Coupons and partner codes | ✓ | ✓ | – | ✓ | own partner codes | – | – |
| AI settings (₹ per credit, $→₹, model prices) | ✓ | ✓ | – | ✓ | – | – | – |
| Spike limits, keeping period | ✓ | ✓ | – | – | – | ✓ | – |
| App releases (APK upload) | ✓ | ✓ | – | – | – | ✓ | – |
| Product list and aliases | ✓ | ✓ | – | – | – | ✓ | – |
| Client errors | ✓ | ✓ | ✓ | – | – | ✓ | – |
| Revenue, credits and margin reports | ✓ | ✓ | – | ✓ | own sellers | – | ✓ |
| Team members and roles | ✓ | ✓ (not Owners) | – | – | – | – | – |
| Activity log of the team | ✓ | ✓ | own | own | own | own | – |

A request above a role's credit limit is saved as **waiting for approval** and goes to Commercial / Admin / Owner, who approve or reject it (both logged).

"Own sellers" for Sales: sellers who signed up with that salesperson's partner code or whose store they created.

---

## 8. Rollout

1. Build and test locally (sanity tests and new tests for credits, consent, spike guard, expiry).
2. Deploy with credits **off** (Admin switch). Admin pages and cost tracking start recording real costs, but nothing is charged.
3. Owner sets `ANTHROPIC_API_KEY` and `SCAN_MODEL=claude-sonnet-5-5` on Railway, sets plan prices (3,000 / 4,500) and the AI settings, and checks a week of real costs in Admin.
4. Owner turns credits **on**: every store gets its monthly free credits; consent screens start appearing.
5. New APK with the credit screens, uploaded through Admin → App download.

---

## 9. Still open (defaults used unless the owner says otherwise)

| Question | Default in this design |
|---|---|
| Recharge packs | 25 / 50 / 125 credits, plus "Other amount" (minimum 25) |
| Can staff recharge? | No, owner only |
| Credits on the Free plan after the 5 once | None; they can recharge |
| Model | Sonnet 5.5 for everything; Haiku-first for bill scans can come later |
