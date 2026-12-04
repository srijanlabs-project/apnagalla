# ApnaGalla — Phase 1 Plan

Status: **approved** (M1 built) · App name: **ApnaGalla** · Date: 24 Nov 2026

## 1. Goal
A simple, offline-first invoicing app for small businesses. The owner and staff use it on several Android phones (and in a browser), and it syncs to the business's own online database. It never needs Google services on the device. Its standout feature: **photograph a handwritten bill → get a draft invoice**.

## 2. Decisions so far
| Topic | Decision |
|---|---|
| App approach | **Capacitor + React**: one web app, packaged as an Android app and also hosted as a website |
| Distribution | **Google Play Store** (plus the web version) |
| Google services | None on the device (no Firebase, no Google services) |
| Users | **Owner + staff** on several phones, sharing one business account |
| Login | **Phone number + SMS OTP** from day one (Indian SMS provider such as MSG91 or 2Factor; needs TRAI DLT registration) |
| Tax | Simple tax % per item or line (no GST rules) |
| Data | Offline-first on the phone; syncs to an online database whenever there is internet |
| Invoice numbers | One series per business, shared by all phones; **blocks of numbers reserved for offline use** |
| Backend hosting | **Railway**: Node API + PostgreSQL + storage bucket |
| Bill scanning | Photo → draft **sales invoice** → user checks and saves. Online only (photos taken offline wait in a queue). **Free AI vision tier now**, provider swappable later |

## 3. Phase 1 features
1. **Login and setup:** phone OTP → create a business (name, logo, address, phone, UPI ID, bank details, invoice prefix) → done in about 2 minutes.
2. **Team:** the owner adds staff by phone number; staff sign in with OTP and join the business.
3. **Customers:** name, phone, address, opening balance; running balance and a customer statement.
4. **Items catalogue:** name, unit, default price, tax %.
5. **Invoices:** add items from the catalogue (or free-typed lines), quantity, rate, discount, tax %, round-off, due date, notes.
6. **Estimates:** a quotation that converts to an invoice in one tap.
7. **Payments:** set each invoice to **Unpaid / Paid / Partially paid** (enter the amount paid; pending is calculated; it can never exceed the invoice total); overdue list. Details in [SPEC.md](SPEC.md) §3.
8. **PDF and sharing:** a clean A4/A5 invoice PDF in one of **3 designs** with logo, **UPI QR code** and bank details; share by WhatsApp, email or any app; WhatsApp payment-reminder message ready to send.
9. **Dashboard:** this month's sales, money received, money outstanding, overdue count, recent invoices.
10. **Scan bill → draft invoice:** see section 7.
11. **Account and Play Store essentials:** in-app "Delete my account", privacy policy link, logout from all devices.

**Not in phase 1:** expenses / profit & loss, purchases and stock, GST and e-way bills, receipt-printer support, recurring invoices, more than one business per login, Hindi interface.

## 4. Roles
| Action | Owner | Staff |
|---|---|---|
| Create invoices, estimates, customers; record payments | ✅ | ✅ |
| Edit or delete a saved invoice or payment | ✅ | ❌ (owner can allow edits later) |
| See dashboard totals and all reports | ✅ | Own invoices only |
| Business settings, items catalogue prices, team | ✅ | ❌ |

## 5. Architecture
```
Android app (Capacitor)  ┐
Web app (browser)        ┘ React + TypeScript + Vite + Ionic UI
   │  Local DB: IndexedDB (Dexie) — all data available offline
   │  Sync queue + photo upload queue
   ▼ HTTPS (JWT)
Railway
   ├─ API service: Node + TypeScript (Fastify)
   │    ├─ Auth (SMS OTP via MSG91/2Factor)
   │    ├─ Sync endpoints (push / pull)
   │    ├─ Invoice-number allocator
   │    └─ Scan service → AI vision provider adapter (free tier first)
   ├─ PostgreSQL (source of truth)
   └─ Storage bucket (bill photos, logos)
```
- **Device features through Capacitor plugins (no Google services needed):** camera / gallery, filesystem, share sheet, network status.
- **PDFs are generated on the phone**, so sharing also works offline.

## 6. Sync design
- Every record has an **ID generated on the phone** (UUID), plus `business_id`, `updated_at`, `updated_by`, `device_id`, `deleted` (soft delete).
- **Push:** local changes queue up and are sent in batches when online.
- **Pull:** the server keeps an increasing change number for every change; each phone asks for "all changes since #N".
- **Conflicts:** if two phones edit the same record, the latest edit wins. Conflicts stay rare because:
  - payments are **only ever added**, never edited in place (a correction is a reversal plus a new entry);
  - staff can't edit saved invoices;
  - balances and invoice statuses are **calculated from the records**, never stored, so they can't fall out of step.
- **Online:** sync runs on app open, on reconnect, after each save (debounced) and every few minutes.

## 7. Invoice numbering
- One series per business, e.g. `INV/26-27/0001`; the **prefix is configurable, and numbering restarts each financial year** (1 April).
- **Online:** the server gives out the next number straight away (strictly in order).
- **Offline:** each phone holds a **reserved block of 10 numbers**, topped up automatically when online and fewer than 3 remain.
- **Known trade-offs (accepted):** numbers can be out of date order across phones, and an unused block can leave gaps.

## 8. Scan bill → draft invoice
1. Take a photo or pick one from the gallery (multi-page allowed) → it is resized and compressed on the phone.
2. **Offline:** the photo is saved locally as "Waiting to scan". **Online:** it uploads to the API.
3. The server sends it to the AI vision provider with a fixed output format:
   `{customer_name, phone, date, items:[{name, qty, unit, rate, tax_pct}], discount, total, notes}`
4. Back on the phone:
   - customer and items are **matched to existing records** (unknown ones marked "New");
   - uncertain fields are highlighted;
   - a mismatch between the bill's total and the calculated total gets a warning.
5. The user checks it → **Save** (never saved automatically). The photo stays attached to the invoice.
6. **Provider adapter:** free tier now (rate-limited; images may be used for training under free-tier terms, which we tell users), switched to a paid no-training provider later by changing a setting.
7. A monthly scan limit per business protects the free quota.

## 9. Main screens
Login (phone → OTP) · Business setup · Home dashboard · Invoices list / detail / editor · Estimates · Customers list / detail (statement) · Items · Record payment · Scan bill → review draft · Team · Settings (business, invoice, account deletion) · Sync status indicator

## 10. Milestones
| # | Milestone | Outcome |
|---|---|---|
| M1 | Foundation | Repo, React + Capacitor app shell, local DB, Railway API + Postgres, OTP login (test mode) |
| M2 | Core invoicing | Customers, items, invoices, estimates, PDF + share, working fully offline |
| M3 | Sync + team | Push/pull sync, numbering blocks, staff invites, roles |
| M4 | Payments + dashboard | Payments, statuses, overdue, reminders, dashboard |
| M5 | Bill scanning | Upload queue, AI adapter, review screen, matching |
| M6 | Release | Privacy policy, account deletion, Play Store build and listing, web deploy |

M1 and M2 are done. From here the work follows the client-approved **4 releases** in the
"ApnaGalla — Retailer Requirements" doc (24 Nov 2026); M3–M6 are folded into them.

### Release 1 (P0) — daily billing, shared and safe
Built in this order; each step is tested and committed before the next.

| Step | Scope | Status |
|---|---|---|
| R1.1 Accounts and stores | Several stores per owner (up to 10), staff in several stores with a role per store, owner pauses / turns on staff per store, one phone per login (new phone signs the old one out) + web login, device list with remote sign-out, web can't create or edit invoices, store switcher | Done (branch `feat/r1-accounts-stores`) |
| R1.2 Sync | Push/pull of all store records (latest edit wins per record; server enforces owner-only settings, staff/web limits on saved invoices), server-allocated numbers per store and series (online: one at a time; offline: block of 10), sync on open / reconnect / after save / every 3 min, sync status chip | Done |
| R1.3 GST billing | Store GST type (regular / composition / unregistered), GST and non-GST bills with their own series, HSN, CGST+SGST / IGST from place of supply (shipping address), credit notes, number pattern | Done |
| R1.4 Counter | Quick-sale screen, camera barcode, sq ft / running ft billing, dated part-payments with modes and split, on-screen UPI QR, returns, delivery date + day-before alert | Done |
| R1.5 Catalogue | Category tree, item barcode / HSN / purchase price / MRP, Excel import of items and customers, GSTIN check via the client's GST API | Done |
| R1.6 Print and languages | Bluetooth thermal printing (2" / 3"), English / Hindi / Gujarati / Punjabi | Done (translations to be reviewed; printing to be tried on real printers) |
| R1.7 Admin and security | Admin panel (create / suspend stores), app PIN, secure token storage, tenant-isolation tests, rate limits, backups, monitoring | Done (lock and fingerprint to be tried on a phone) |

### Release 2 — stock, purchases, money
Started 25 Nov 2026; built without stopping for each design question (owner's call), using the
defaults below. Each can still be changed.

| Step | Scope | Status |
|---|---|---|
| R2.1 Stock | Stock per item worked out from opening stock, adjustments (damage, theft, count, other), purchases, sales and returns; low-stock level per item, low-stock / reorder list, stock value at cost | Done |
| R2.2 Purchases | Suppliers (GSTIN, opening balance), purchase orders (PDF to WhatsApp, from the low-stock list), purchase bills that add stock and update cost / MRP, purchase returns, supplier ledger and payments, expenses with categories | Done |
| R2.3 Khata and cash | Running ledger per customer, khata payment settling oldest bills first (extra = advance, used later), credit limit warning, statement PDF for a date range, WhatsApp balance reminder with UPI link, daily cash book, day-end cash count | Done |
| R2.4 Dashboard and reports | Home: today's sales, cash, UPI, credit given, receivable, payable, low stock. Reports: sales (by day, staff, mode), items and categories, stock, GST (sales and purchase registers, HSN summary, tax summary), profit, day book, staff and store, deliveries, receivables and payables; Excel / PDF export | Done |
| R2.5 Backup and scanning | Nightly Excel by email / Google Drive / OneDrive / Dropbox; scan a supplier bill into a purchase draft. Both switch on when their keys are set | Done (switches on when keys are set) |

R2 decisions (defaults):
- Stock is never stored as one number (two phones would overwrite each other); it is added up from
  records: opening stock and adjustments (`stockMoves`, added only), saved purchase bills and
  purchase returns, saved bills (sales) and return credit notes. Selling below zero is allowed (the
  shop may not have entered all stock yet); the item shows a negative stock in red. Services and
  area-priced items don't track stock.
- Purchase orders and purchase bills don't need the legal number series: POs are numbered
  PO/{FY}/{person letter}{n} on the phone; purchase bills keep the supplier's bill number.
- Purchases, suppliers and the supplier ledger follow the store's "staff can see purchase prices"
  setting: when off, staff phones don't receive them and can't add them. Expenses can be added by
  anyone (petty cash), changed only by the owner.
- A khata payment is split on the phone into entries on the customer's oldest unpaid bills; what is
  left over is kept on account (advance) and can be used on a later bill ("Use advance"). The
  opening balance is settled first.
- Cash book is per store per day: opening (last day-end count) + cash received − cash refunds −
  cash expenses − cash supplier payments. Day-end saves the counted cash and the difference.
- Reports are worked out on the phone / web from the synced data, so they work offline.
- The nightly Excel and bill scanning run on the server and need keys the owner provides.
- Bill scanning: Claude reads the photo into a purchase draft (supplier by GSTIN or name, items by
  name; anything new stays a new line); the person checks every line before saving. A store can scan
  100 bills a day (`SCAN_PER_DAY`). Scanning the shop's own paper sales bills is R3.
- Reports done: sales by day (staff filter), money received by mode, item-wise, category-wise,
  delivery, stock (value at cost), low stock, slow movers, sales and purchase registers, HSN summary,
  GST summary (output − input), profit (current cost price), expenses, day book, receivables,
  payables, staff-wise and store-wise. Each shares as PDF or Excel.
- Not yet (R3 or later): GSTR-1 JSON export, custom saved reports, cheque bounce handling, auto UPI
  confirmation, credit limit blocking (it only warns), customer groups and price levels.

### Release 3 — shop types, plans, growth
Started 25 Nov 2026, built without stopping for each design question (owner's call), using the
defaults below. Each can still be changed.

| Step | Scope | Status |
|---|---|---|
| R3.1 Jobs | Job-work orders (measurement → quote → advance → in progress → ready → delivered, photos, due date) and repair job cards (device, IMEI, problem, accessories, technician); bill from the job with the advance used || Done |
| R3.2 Switching | Import items, customers, suppliers and balances from Vyapar, Khatabook or any Excel || Done |
| R3.3 Items | Variants (size / colour, own stock, barcode and price), several units per item (box = 12 pcs), price levels (retail / wholesale / special) by customer type || Done |
| R3.4 Electronics | Serial / IMEI per unit (in on purchase, out on sale), warranty dates, serial search, finance / EMI payment mode || Done |
| R3.5 Selling | Offers (category % off, buy X get Y, combo price), bulk price update with history, reorder suggestions from sales speed, barcode labels and price stickers || Done |
| R3.6 Control | Staff permissions per person, credit limit that can block, delivery challan, exchange in one bill, cheque tracking (pending / cleared / bounced), GSTR-1 export, custom saved reports || Done |
| R3.7 Plans | Free / paid plans, trial, coupon / referral / partner codes, payment link, GST invoice to the shop, renewal reminders, grace period; scan the shop's paper sales bills; photos on items and bills || Done (payments need Razorpay keys; plan prices from the client) |
| R3.8 Security | Scope and checklist for the external penetration test (the test itself is done by an outside firm) || Scope ready (docs/security-test-scope.md); test by an outside firm |

R3 decisions (defaults):
- Jobs are estimates with a job stage (work or repair), so quotes, area pricing, PDFs and "make
  bill" are shared. The advance is a khata payment on account tagged with the job, and is used on
  the bill automatically. Photos are small JPEGs (up to 6 per job); sync sends records in batches
  of at most ~4 MB so photos never make one upload too big.
- Variants are separate items grouped under a parent (e.g. "Shirt" → "Shirt · M · Red"), so stock,
  barcode and price per variant reuse everything items already do.
- Several units: an item has its base unit (stock is kept in it) and other units with a factor
  (box = 12 pcs) and their own price. A bill or purchase line in boxes moves 12 × the quantity.
- Price levels: retail (the item price), wholesale and special. A customer has a type (retail,
  wholesale, special); their bills use that level's price when the item has one.
- Serials: an item can "keep serial / IMEI numbers". Purchases record the numbers that came in,
  sales pick from the ones in stock; the bill prints them with the warranty end date.
- Offers apply themselves on the counter screen and in the bill editor as line discounts, shown as
  "Offer: …"; the cashier can remove one. Only the owner makes offers.
- Bulk price update: by category, ±% or ±₹, rounded to ₹1 / ₹5 / ₹10, preview first; each item keeps
  its last 20 price changes.
- Staff permissions per person: see costs and purchases, most discount %, view reports, edit items,
  delete drafts / customers. "Staff can see purchases and cost prices" becomes the starting value.
- Delivery challan: its own number series (DC); goods leave stock on the challan, and the bill made
  from it doesn't take them out again.
- Exchange: a return credit note on the old bill and the new bill in one step; the returned value
  pays the new bill (no cash moves unless there is a difference).
- Cheques: a cheque payment counts as received; it is listed as pending until marked cleared; a
  bounced cheque is voided by the owner and the bill is pending again.
- GSTR-1 export in the GST offline tool's JSON (B2B, B2C small, credit notes, HSN, documents) plus
  Excel; check with the CA before filing.
- Plans: the mechanism is built; the client sets plan names, prices and limits in the admin panel.
  New stores get a 30-day trial of the top plan, then 7 grace days, then the Free plan's limits
  (placeholder plans: Free, Basic ₹299 / month, Pro ₹599 / month, before GST). Codes: coupons (% off,
  ₹ off or free days, optionally a partner's), and each store's own referral code (10% off for the
  new shop). A paid link extends the plan and numbers a GST invoice AG/{FY}/{n} (SAC 997331, 18%).
  Limits are not enforced until the client switches them on (`PLANS_ENFORCED`). Payment by
  Razorpay payment link (keys needed); UPI autopay comes after the Razorpay account is ready.
- Paper sales bills: a photo of a bill-book page becomes a draft bill (customer, items, the paper's
  number as reference, the photo attached); saved, it gets a normal number.
- Not yet (later): UPI autopay mandates, Indian-language PDFs, pharmacy batches / expiry, store-wise
  limits on the number of stores (counted only when a store is created — to add with plans enforced),
  an SMS renewal reminder (the app shows one on Home).

### Release 4 — reach, control, many stores
Agreed 25 Nov 2026 (scope chosen by the owner from the client's R4 list plus their own points);
built without stopping for each design question, using the defaults below.

| Step | Scope | Status |
|---|---|---|
| R4.1 Billing | Barcode scan in the invoice / estimate editor (asks before adding a repeat), private notes on a bill (never printed), bill photos printed on a page after the bill, WhatsApp button straight to the customer's chat with the PDF, non-returnable items, "+ New" with invoice / estimate / delivery challan | Done |
| R4.2 Offers | ₹ off offers (with a minimum bill), coupon codes typed at billing (uses, dates, minimum bill) | Done |
| R4.3 Credit and advances | Return credit note: refund now or keep as credit (never both); pay with a credit note; advances on any estimate or challan, used on its bill | Done |
| R4.4 Job work | sq m and running metre, sizes in m / cm / mm, quantity typed directly; "work order" switch inside the estimate | Done |
| R4.5 Wi-Fi printing | Wi-Fi receipt printers by IP address; A4 printers through Android's print screen | Done |
| R4.6 Roles and control | Warehouse team (deliveries only, marks delivered with a photo), accountant (read-only login), lock old bills, "may cancel bills" permission, Tally export | Done |
| R4.7 Many stores and staff | Stock transfer between stores, owner dashboard across stores, staff attendance, salary and advances | Done |
| R4.8 Phone alerts | Low stock, overdue payments, daily summary as phone notifications (no Google services) | Done |

On hold (client's R4 list): customer khata link, WhatsApp catalogue / orders, voice billing,
recurring bills, review link, iOS app.

R4 decisions (defaults):
- Private notes: a separate "Notes for us" box on bills and estimates; shown in the app only, never
  on the PDF, receipt or WhatsApp text.
- WhatsApp: Android opens WhatsApp in the customer's chat (their number, even if not in contacts)
  with the PDF attached; the seller taps send. It uses WhatsApp's chat-id share, which is widely
  used but not documented by WhatsApp; if it fails, the normal share sheet opens.
- Warehouse and accountant are kinds of staff login (Team → a person → Kind of login), so invites
  and number series work as before. Warehouse sees bills, challans and job orders to deliver
  (More → Deliveries) and marks them delivered with a photo (stored on the bill); nothing else,
  and never cost prices. Accountant / CA sees everything (costs if the owner allows), including
  GSTR-1 and the Tally export, and changes nothing; the server refuses any change from them.
- "May cancel bills" is a staff permission (off by default). Old bills lock after N days and / or
  up to a "books closed" date (Invoice settings); a locked bill still takes payments and notes,
  nothing else, not even from the owner; corrections go on a credit note.
- Stock transfer: owner of both stores only; two linked stock entries (out of one store, into the
  other); the item in the other store is matched by barcode, then name, else copied there.
- Staff pay: staff are a list of people (with or without an app login), owner-only. Only
  absences are marked; unmarked days count as present. Monthly salary is earned per day; daily
  wage × days. Advances and salary are "Salary" expenses, so the cash book and profit stay right;
  an advance is recovered from a later salary.
- Wi-Fi printers: raw ESC/POS to the printer's IP address (port 9100); the phone and printer must
  be on the same Wi-Fi.
- Credit notes keep one choice: refund (cash / UPI / bank) or "keep as credit". Credit kept can
  pay any later bill of that customer (payment mode "Credit note"); for a walk-in, by the credit
  note number.
- Phone alerts are local notifications planned by the phone whenever the app runs or data changes
  (no Google push), set per phone in More → Phone alerts: low stock and overdue money each
  morning, the day's summary at closing time with the figures as of the last change synced.
- Tally export (Reports → GST): Tally's XML import with Sales, Credit Note and Purchase vouchers,
  ledgers Sales / Purchase / CGST / SGST / IGST (Input … for purchases) / Round Off, parties by
  customer / supplier name (walk-ins to Cash). Payments are not exported yet. The CA should check
  the ledger names once before the first import.

### Release 5 — global product reference
Agreed in outline 25 Nov 2026; plan and first decisions 26 Nov 2026. Barcodes are out of scope.

Goal: when a shop adds an item, it picks from a shared product list instead of typing everything.
A shop with its own catalogue mostly sees its own items; the shared list stays out of the way.

How it works:
- Global data kept by ApnaGalla: categories, generic items (Wheat Atta) with other names (आटा,
  gehun atta, ਆਟਾ), unit, HSN and GST rate; brands with common misspellings; pack sizes. Product =
  generic item + brand + pack (Aashirvaad Wheat Atta 5 kg). No prices: prices are always the shop's.
- Three things never mixed: generic item, product, the shop's own item (with its prices and stock).
- The owner picks the store's categories when the store is created, or later in Settings →
  Product list (several allowed). Each category's list downloads to every phone of the store's
  team (about 0.5–2 MB), then only changes; it works offline.
- A read-only suggestion list, never added to the shop's items in bulk. Picking a suggestion copies
  name, unit, category, HSN and GST into a new item of the shop; the shop adds price, cost, MRP
  and opening stock. Later changes to the global list don't change the shop's items.
- Typing "fortune oil 1" matches brand, generic item, size and unit on the phone (spelling
  mistakes and Indian-language names too); the shop's own items come first, so nothing is
  duplicated. A shop can switch suggestions off.
- A shop's own items stay private. Only the ApnaGalla team edits the global list (admin console,
  by hand or Excel).
- Starts inside the ApnaGalla server (own tables and download); a separate service for Quicksy and
  others when a second product needs it.

Decisions (26 Nov 2026):
- First data: ApnaGalla drafts a starter list (Excel) for the client to review before upload.
- First store categories: Kirana, Hardware (with electrical) and Garments.
- Suggestions appear in New item, and when an item not in the shop's catalogue is typed while
  billing (invoice, estimate, counter) or on a purchase bill.

| Step | Scope | Status |
|---|---|---|
| R5.1 Data store | Server tables (categories, generic items, other names, brands, packs, products), admin screens, Excel upload / download | Done |
| R5.2 Download | Each phone gets its store's categories, then only changes; kept offline | Done |
| R5.3 Search | Offline matching on the phone: brand + item + size + unit, misspellings, Hindi / Gujarati / Punjabi names; shop's items first | Done |
| R5.4 New item and onboarding | Suggestions fill New item; store categories at sign-up and in Settings; switch off | Done |
| R5.5 Billing and purchases | Suggestions for items not yet in the catalogue while billing and on purchase bills (saved as a new item) | Done |
| R5.6 Starter data | Draft list for Kirana, Hardware, Garments with HSN / GST for the client's review | Draft ready (docs/product-list-review.xlsx: 1,502 kirana, 1,505 hardware, 485 garments, 383 spellings); waiting for review |

How to load the list: admin console (web, /admin) → Product list → pick the section → Upload
sheet (.xlsx or .csv with the columns Category, Item, Brand, Size, Size unit, Sell unit, HSN, GST %,
Other names, Notes; other names separated by ";"). Re-uploading updates rows by item + brand + size;
"Replace the whole section" also removes rows not in the sheet. Other spellings: a two-column
sheet (Word, Means). Phones pick changes up within a few hours, or at once from More → Product list.

New shop types (27 Nov 2026): Fruits and vegetables, Acrylic and laser cutting, Cakes and bakery are
product-list sections too. Draft lists are sheets in docs/product-list-review.xlsx (136 / 98 / 130 rows, local
names for produce, HSN and GST after the Sept 2025 change, laser work as SAC 998898 at 18%); waiting for the
client's review, then upload in the admin console under each section.

Still open: someone on the client side to keep the list clean over time; "learning" from names
many shops type that aren't in the list (later, needs consent in the terms); Excel import filling
missing HSN / GST from the list (later).

Pending (not scheduled yet):
- **iPhone app.** Needs an Apple Developer account ($99/yr), a Mac or cloud Mac builds, and an iPhone to
  test. Work: add the iOS project, icons and launch screen, permission texts (camera, Face ID,
  Bluetooth, notifications), BLE printers only on iPhone (Apple blocks classic Bluetooth printers),
  Face ID wording, Keychain cleared after reinstall, iPhone fonts for receipts, notch / home-bar
  layout, "Android app" texts. App Store also needs in-app account deletion, a reviewer login,
  a privacy policy and the privacy form. About 3–4 days plus Apple's approval and review.
  Open questions: Mac or cloud builds; individual or company account; are BLE-only printers OK.
- **Automatic APK downloads** (GitHub Releases on every deploy), later Google Play internal testing.

Known gaps after R1.2:
- A phone signed out because the same login was used on a new phone loses changes it had not
  uploaded yet. Sync runs 2 s after every save, so this is usually nothing; a grace upload for the
  old phone is a later improvement.
- Records sync whole: if two phones edit the same customer at the same time, the later save wins
  for every field of that customer.
- Server data is kept as JSON per record (`sync_records`); typed tables for reports come with R2.

R1.3 decisions and gaps:
- Store GST type lives in the business profile. A store set up earlier counts as regular only if
  its tax ID is a valid GSTIN; otherwise it is "not registered" and new bills carry no GST.
- Regular stores choose per bill: tax invoice (GST) or bill without GST (own series, BILL prefix).
  Composition and unregistered stores have one series and never charge GST.
- Place of supply: shipping address state → billing address state → buyer's GSTIN → store's state;
  it can be changed by hand. Same state = CGST + SGST (UTGST in UTs without a legislature),
  otherwise IGST. Split per tax rate; CGST takes the odd paisa.
- GSTIN check is offline (format, state code, check digit). Checking that it is active needs the
  client's GST API (R1.5).
- Credit notes: owner only, made from a saved invoice (lines copied, quantities editable), at most
  the invoice total less earlier notes; they lower what the customer owes. An invoice with credit
  notes can't be cancelled until they are.
- Default GST rates for new stores: 0, 3, 5, 18, 40 (GST 2.0 slabs).
- Not yet: reverse charge, e-invoice (IRN) / e-way bill, debit notes, HSN summary on the PDF.
- Numbering (decided 25 Nov 2026, replaces the block of 10 from R1.2), set in Invoice settings:
  - **Each person has their own series (default).** The owner's numbers have no letter
    (INV/26-27/0001); staff get B, C, D… in join order (INV-B/26-27/0001), which the owner can
    change on the Team screen until it is on a saved bill. Re-joining gives the old letter back.
    The phone numbers bills itself, continuing after the highest number it has seen in its
    series, so it never runs out offline. Estimates stay one shared series.
  - **One series for everyone.** Each phone holds a block sized to its own use (about 3 days,
    20–200), uses it first even when online, tops up at half. Unused numbers go back to the
    server on logout (and when the store switches mode or the year ends); the server hands
    them out again first, so gaps fill.
  - The server refuses a document whose number another document already has, and staff can
    only number bills in their own series.
  - Default bill-without-GST prefix is BOS so staff numbers fit GST's 16 characters.
  - Remaining gap: a removed or lost phone's unused block (shared mode) can't be returned.

R1.4 decisions (25 Nov 2026) and gaps:
- Payments are their own records (payments table), added and never edited; the owner voids a
  mistake. Paid / pending / refund due are worked out from entries + saved credit notes, never
  stored on the invoice. Old single paid amounts were converted to one entry each.
- Any staff member can take a return on any bill (credit note, reason "return") and refund what
  was overpaid; price cuts, editing saved notes and cancelling stay with the owner.
- Counter: walk-in customers pay in full; named customers may pay part or later. Hold = a draft
  marked held. UPI on screen is a QR for the exact amount; the cashier confirms receipt (no bank
  check). WhatsApp text bill for quick sales.
- Barcodes: in-app ZXing scanner (no Google services); USB/Bluetooth scanners work as keyboards.
- Area billing is a store setting; quantity comes from length × width × pieces (ft or inches).
- Delivery date + assignee on bills and estimates; local phone alert the day before at the
  store's alert time (default 09:00); Home lists overdue / today / tomorrow. Anyone can mark
  delivered.
- Not yet: stock (returns don't restock), delivery challan, exchange in one bill, staff discount
  limit, khata payments not tied to one bill (R2). Alerts only for the store open on the phone,
  and none on the web. Camera scanning and alerts need checking on a real phone.

R1.5 decisions (25 Nov 2026) and gaps:
- Categories: a tree up to 3 levels, owner-managed; items have one category.
- Items: code / SKU, MRP (warning above MRP; MRP column on bills is an Invoice design option, off
  by default), purchase price. "Staff can see purchase prices" is a store setting, off by default;
  when off, the server never sends cost to staff phones and keeps it when staff edit an item.
  (Staff phones that already received cost while it was allowed keep that copy.)
- Import from .xlsx / .csv with a preview; on matches the owner picks Update or Skip each time.
- GSTIN lookup: our server calls the client's GST API (key only in Railway), caches answers 30
  days and allows GST_LOOKUPS_PER_DAY calls per store (default 200). Provider: GSTZen
  (POST https://my.gstzen.in/api/gstin-validator/, headers Token + x-api-version 1.0, body
  {"gstin"}). Its response schema isn't public, so fields are read by name (GSTZen-style and GST
  portal names); if the legal name isn't found, the server logs the response's field names only.
  Confirmed live on Railway (25 Nov 2026): GSTZen answers {status, gstin, valid,
  company_details{legal_name, trade_name, company_status, gst_type, registration_date, pradr{addr1,
  street, city, pincode…}}}, mapped exactly. Railway reads the key from GST_VALIDATION_API_KEY;
  the plain endpoint + Token header is used (the other project's "j" endpoint needs a login).

### Releases 6–10 — everything in the Vyapar feature list
Planned 26 Nov 2026 from the Vyapar feature list the owner shared ("I want everything in ApnaGalla
too"). Each line of that list was checked against the app; what ApnaGalla already has is not
repeated here. The owner asked for R6 to be built in auto mode (defaults below, each can change).

Already in ApnaGalla (no work): GST / non-GST bills, inclusive / exclusive tax, 3 bill designs,
logo and signature, number patterns, line and bill discounts, CGST / SGST / IGST, estimates and
quotes → bill, duplicate, cancel, PDF, print (thermal, Wi-Fi, A4), WhatsApp share, UPI QR, counter
billing, barcode scan and labels, cash / UPI / card / bank / cheque / split, MRP, returns and credit
notes, categories in a tree, item photos, code / SKU, HSN, GST rate, cost / MRP / retail /
wholesale / special prices, several units, opening stock, live stock, stock value, low-stock alerts,
stock count and adjustments, transfer between stores, serial / IMEI, negative stock, Excel import,
purchase orders → purchase bills, purchase returns, supplier ledger and payments, khata with
opening balance, credit limit, statements, partial payments and advances settled oldest-first,
cheques, receivables / payables, cash book, day book, expenses, GSTR-1 (JSON and Excel), GST
summary for GSTR-3B, HSN summary, delivery challans, job orders, all-stores dashboard, staff logins
with roles and permissions, accountant login, devices, audit log (admin), nightly Excel backup to
email / Drive / OneDrive / Dropbox, Tally export, and phone alerts.

| Release | What it adds |
|---|---|
| **R6 Money and books** | Bank accounts with opening balance and a **bank book**; every UPI / card / bank / cheque entry goes to an account; **cash ↔ bank** deposits, withdrawals and transfers; **other income**; expenses with **own categories, paid-to, photo and repeating (rent, salary…)**; **loans** taken and given (EMI, interest); **payment receipts** (customer) and **payment vouchers** (supplier) as PDF / WhatsApp; reports: **bank statement, cash flow, profit & loss statement, other income**; financial-year filters; Home shows bank balance and this month's expenses and profit |
| R7 Accounts and GST returns (built) | Ledgers for every party and account, **journal entries**, chart of accounts (Tally-style groups), **trial balance, balance sheet**, capital and drawings; **GSTR-2B match** (upload the portal file, see missing / mismatched bills), proper **GSTR-3B** and **GSTR-9** sheets, input / output tax registers, taxable / exempt / nil sales; owner **activity log** in the app; reports **purchases by item**, **expenses by paid-to**, **sales by customer**; **customer, item and category filters** on reports; Home cards for **total purchases**, **stock value** and **other income** |
| R8 Orders and stock depth (built) | **Sales orders** (status, part delivered, pending order report, order → bill), **proforma invoice**, **batch and expiry** (pharmacy, FMCG: pick batch on sale, expiry report), **godowns** inside a store with transfers, **item stock history**, purchase **expenses spread into cost** (freight, loading), purchase **due dates and supplier reminders**, **recycle bin** (restore deleted items, customers, bills), **weighing-scale barcodes** (price / weight inside the barcode), **consignment** (goods sent on sale-or-return: what is out with whom, sold, returned) |
| R9 Customers and online store (built) | **Party groups**, **customer-specific prices**, **loyalty points**, **automatic payment reminders** (WhatsApp / SMS on a schedule), **online store** (catalogue link with prices, customer orders → bill), share catalogue, import phone contacts, email bills |
| R10 Government links and data (built) | **E-invoice (IRN, QR)** and **e-way bill** through a GSP, **Tally import**, full **backup and restore** (Google Drive / file, one tap), field sales staff (visits with location, orders taken in the field), import from Vyapar backups |

A line-by-line check of the Vyapar list (26 Nov 2026) found 8 lines no release had; they were
added above: purchases by item, expenses by paid-to, sales by customer, customer and item filters
on reports, Home cards for purchases and stock value (R7), consignment (R8). A category filter and
an other-income Home card were added to R7 with them. Not planned: reading
weight from a scale over a cable (R8 covers scale barcodes), and a support team (not app work).

Needed from the client for later releases: a GSP account for e-invoice / e-way bill (R10, paid,
e.g. through the GST API provider), the SMS DLT templates for automatic reminders (R9), and a
domain for the online store (R9).

#### Release 6 — money and books
Started and built 26 Nov 2026 in auto mode (not deployed yet).

| Step | Scope | Status |
|---|---|---|
| R6.1 Accounts | Bank accounts get an opening balance (date) and can be marked "not on bills"; UPI / card / bank / cheque payments, supplier payments and expenses carry an account (picked when the store has more than one, else the default); cash ↔ bank deposits, withdrawals, transfers and balance corrections; bank book per account; Home: bank balance || Done |
| R6.2 Income and expenses | Other income (interest, rent received, commission, scrap sale, discount received, other + own categories); expenses with own categories, paid-to, bill photo; repeating expenses (every month / week) shown as "due" with a Pay button || Done |
| R6.3 Loans | Loans taken (bank, person) and given: opening balance, interest %, EMI; entries for money received / repaid, interest and charges, from cash or a bank account; loan statement || Done |
| R6.4 Receipts | Payment receipt for money received (bill or khata), payment voucher for money paid to a supplier: PDF, print and WhatsApp || Done |
| R6.5 Reports | Bank statement, cash flow (cash and bank, in and out by kind), profit & loss statement (sales − returns − cost of goods = gross profit; − expenses + other income − loan interest = net profit), other income; This / last financial year in date filters; Home: this month's expenses and profit || Done |

R6 decisions (defaults):
- Bank accounts already exist for printing on bills; they now also hold money. An entry without
  an account (all entries before R6) counts in the store's default account. UPI money goes to
  the default account unless another is picked.
- Cash ↔ bank moves, other income, loans and repeating expenses are owner-only (the accountant
  login sees them, other staff don't). Expenses can still be added by anyone (petty cash).
- Repeating expenses are never paid by themselves: the Expenses screen lists what is due and
  "Pay" records it, so two phones can't pay rent twice.
- Loan interest is an expense (loan taken) or other income (loan given); repaid principal is not
  an expense. EMI = principal + interest typed per payment (the bank's split), not worked out.
- Receipts are numbered from the entry (RC-date-short id); they are not a legal series.
- Profit & loss values goods sold at the item's current cost price, like the profit report.
- A cheque counts in the bank on the day it is marked cleared; a pending cheque is not money yet.
  Money in "other" mode stays out of both the cash book and the bank book.
- Bank accounts sync to every phone of the store (they print on bills), so a staff phone holds
  the opening balance in its data, though no screen shows it. Moves, income and loans don't
  reach staff phones at all (only the owner and the accountant login).
- Only the owner adds a repeating expense (a toggle when adding an expense: repeats every month on
  that day, days after the 28th count as the 28th).
- Not yet (R7): journal entries, ledgers for every account, balance sheet, trial balance.

#### Owner's requests, 26 Nov 2026 (next, before R7)
Asked for after R6 went live. Built in this order unless the owner changes it.

| # | Request | What is there today | Status |
|---|---|---|---|
| Q1 | Bill photos: upload a picture from the gallery as well as taking one with the camera | Camera only | Done |
| Q2 | An advance is tied to its estimate and customer, and is used only on that estimate's bill | An estimate's advance joins the customer's general advance, so "Use advance" on any other bill can use it | Done |
| Q3 | Estimates in a list of their own | Estimates share one screen with invoices and credit notes (a tab) | Done |
| Q4 | Invoice list: filters by date, customer and payment status; pages instead of one long list | Status chips and search only; every bill loads at once | Done |
| Q5 | Day-end closing is compulsory: after the store's closing time the day must be closed, and the next day can't start until it is | Day-end cash count exists but is optional | Done |
| Q6 | Barcode scanner can't read small barcodes | Low camera resolution, no zoom or focus help | Done |
| Q7 | Everything deleted (bills, estimates, purchase orders…) is kept, not erased | Already kept: delete only marks a record deleted (phone and server); saved bills can only be cancelled. Missing: a screen to see and restore them | Done (recycle bin: More → Deleted) |
| Q8 | A banner at the bottom of every PDF page with the seller's message | No such option | Done |
| Q9 | Membership and loyalty points | Not built (R9) | Design first, then build (moved up from R9 if the owner agrees) |

Q decisions (auto mode, 27 Nov 2026):
- Q1: photos have Camera and Gallery buttons (several pictures at once from the gallery); expense
  bills, job photos and bill scans ask "Take a photo / Upload from gallery". Delivery proof stays
  camera only.
- Q2: an estimate's advance is held for that estimate: it doesn't settle the opening balance, "Use
  advance" on other bills can't take it, and only the bill made from the estimate uses it. The
  customer screen shows "Held for estimates". If the estimate is dropped: return the money, or the
  owner moves it to the customer's general advance. On-account khata money stays a general advance.
- Q3: Estimates (with work orders and challans) is first in More's list; the list filters by kind
  and status. Q4: every bill list filters by dates and customer, shows the count and total, 25 a page.
- Q5: day-end is compulsory by default (Invoice settings → Day-end closing, with the closing time).
  The counter, new invoice and new estimate screens wait until the last day that had business
  (bills, payments or expenses) is closed with a cash count; quiet days need nothing; days before
  the rule began (27 Nov 2026, or when the owner turns it back on) are never asked for. After closing
  time Home reminds to close today; billing late is still allowed. Anyone who bills can close; a
  phone that missed another phone's close can sync from the same screen.
- Q6: scanner asks for an HD picture with continuous focus and tries harder; zoom 1–4× and a light
  when the phone allows; reads GS1 DataBar (fruit stickers), Code 93, Codabar, Data Matrix too;
  "Type the code" when nothing reads.
- Q7: nothing is erased (it never was); More → Deleted lists deleted records by group (bills,
  people, items, money) and the owner brings any back.
- Q8: Invoice design → "Message at the bottom of every page" (up to 200 letters), printed in the
  design colour on every page of bills, estimates and credit notes.

#### Release 8 — orders and stock (built 27 Nov 2026, auto mode; order R8 → R9 → R7 → R10 → R11)

| Step | Scope | Status |
|---|---|---|
| R8.1 Orders | Sales orders (SO series): billed in one or more parts, delivered / pending per line, "Make bill" / "Bill the rest"; proforma invoices (PI series); Pending orders and Items on order reports | Done |
| R8.2 Batch and expiry | Item switch; batch and expiry month on purchase lines; a sale takes the batch expiring first (or the one picked); printed on bills and receipts; Expiring stock report | Done |
| R8.3 Godowns | Godowns inside a store; purchases arrive at, bills leave from a place; moves between places; stock per place on the item; Stock by godown report | Done |
| R8.4 Purchases | Freight / loading charges on purchase bills, spread into item cost by value; supplier credit days set the pay-by date; Bills to pay report; morning phone alert for supplier bills due | Done |
| R8.5 Scale barcodes | Weighing-scale labels (prefix + PLU + weight or price + check digit), layout in Invoice settings, PLU on the item | Done |
| R8.6 Sale or return | Consignment challans: bill what sold, take back the rest, Goods on sale or return report | Done |
| Stock history | Already there before R8 (Items → an item → Stock: every change with the stock after it) | Done |
| Recycle bin | Built as Q7 | Done |

R8 decisions (defaults):
- Orders, proformas and sale-or-return are estimates with a flag, so PDFs, advances (held for that
  document, Q2), sharing and the list are shared. New number series SO and PI (prefixes in Invoice
  settings); sale-or-return uses the challan series DC. Older phones can't number SO / PI until
  updated (the server accepts the new series after deploy).
- Order delivery is counted from saved bills made from the order (each bill line remembers its order
  line); a cancelled bill gives the quantity back. Orders don't move stock; bills do.
- Batch: expiry is a month ("YYYY-MM") as printed on packs; a batch is expired after its month ends.
  When a bill is saved without a batch on a batch item, the batch expiring first that hasn't expired
  is used. Stock without a batch (before the switch) shows as "no batch". Selling an expired batch
  only warns.
- Godowns are a list in the store's settings (owner adds / renames / removes); the shop is the
  default place; moving goods is two stock entries that add to zero, so totals and reports stay as
  they were. Stock transfers between stores are unchanged.
- Freight is shared by each line's value before tax; tax on the charges is not added to cost.
  Supplier payments settle the opening balance, then the oldest bills, for "Bills to pay".
- Scale labels: default layout 2 + 6-digit PLU + 5-digit weight in grams + check digit; items sold in
  kg get kg, items in g get grams; a price label gives price ÷ rate. Each scan is its own line.
- Sale or return: goods leave stock on the challan; the bill for what sold doesn't take them out
  again; goods back are a stock entry tagged with the challan line, never more than is still out.

#### Release 9 — customers and online store (built 27 Nov 2026, auto mode)

| Step | Scope | Status |
|---|---|---|
| R9.1 Groups and prices | Customer and supplier groups (chips on the customer list); a customer's own price for chosen items, used before their type's price (owner only, enforced on the server) | Done |
| R9.2 Loyalty (Q9) | Points on saved bills (named customers), membership levels by the last 12 months' spend with a points multiplier, returns take points back, points pay a bill (bill screen and counter); More → Loyalty points | Done |
| R9.3 Reminders | Payment reminders on a schedule (first after due, then every N days, at most N times, above an amount): today's list with one-tap WhatsApp, morning phone alert | Done |
| R9.4 Online store | Public page /s/<name> with the items marked "show online"; customers send orders (name, phone, address) that arrive as draft sales orders marked online; Home and Estimates show new online orders; share the link | Done |
| R9.5 Price list, contacts | Share a price list (retail / wholesale / special, PDF or Excel); import customers from phone contacts (picker where the browser has one, else a .vcf file) | Done |
| R9.6 Email | Email a bill's PDF from the app through the server (Resend, the key already used for the nightly backup) | Done (needs RESEND_API_KEY on Railway) |

R9 decisions (defaults):
- Loyalty: off until the owner turns it on. Default 1 point per ₹100, a point is worth ₹1, at least 50
  points at a time; levels Silver (from ₹0), Gold (₹25,000 a year, 1.5×), Platinum (₹1,00,000, 2×).
  Points are written on the bill when it is saved (rules changed later don't touch old bills); a
  return takes back points at the base rate. Using points is a payment of mode "Loyalty points" (it
  doesn't change the bill's GST); it never goes into the cash book or a bank. No expiry yet.
- Reminders: WhatsApp can't send by itself from an app, so each reminder is one tap; SMS that sends by
  itself waits for the store's DLT templates. A reminder needs the customer's mobile; a new overdue
  spell starts the count again.
- Online store: no online payment (the shop confirms by phone); prices are retail; only unit-priced
  items; at most 60 lines and 10 orders per 10 minutes from one address; the page is plain HTML (fast
  on any phone). The store name in the link is unique across ApnaGalla.
- Email: the PDF is made on the phone and sent by the server from EXPORT_EMAIL_FROM; 30 emails an hour
  per person. The button shows only when the server has email set up.

#### Release 7 — accounts and GST returns (built 27 Nov 2026, auto mode)

| Step | Scope | Status |
|---|---|---|
| R7.1 Books | Double-entry ledgers worked out from every record (no second entry anywhere); own ledgers in Tally-style groups; journal entries; owner's capital and drawings; trial balance; balance sheet; ledger of any account month by month (More → Books; Reports → Money) | Done |
| R7.2 GST sheets | GSTR-3B (3.1 outward taxable / nil / non-GST, 4 ITC, 5 exempt inward, 6.1 tax to pay after credit) and GSTR-9 annual summary; sales and purchase registers were already there | Done |
| R7.3 GSTR-2B | Upload the 2B (or 2A) JSON from the portal: matched, tax differs, in 2B not entered, entered not in 2B; share as Excel | Done |
| R7.4 Activity log | Owner sees who saved, cancelled or changed bills, voided payments, changed prices, deleted or brought back records (from the server's audit trail; needs the internet) | Done |
| R7.5 Reports | Sales by customer, purchases by item, expenses by who was paid; customer / item / category filters on the sales, item, category, profit and register reports; Home cards for purchases this month, stock value and other income | Done |

R7 decisions (defaults):
- The books are added up from the records each time, like stock, so they always agree with bills,
  payments and the cash book; journals only add what the app doesn't record (capital, drawings,
  depreciation, deposits, opening balances of own ledgers).
- Stock in the books: opening stock entered on items is a direct expense when entered; the stock on
  hand at today's cost price is the closing stock (asset, and off the cost of goods). Old stock
  isn't revalued at the price on the day it was bought.
- Walk-in sales go to one "Walk-in customers" account; customers who paid ahead show as advances
  under liabilities. Cheques sit in "Cheques not yet cleared" until marked cleared.
- Moving money inside a customer's account (advance or credit note used) makes no entry; loyalty
  points used are an expense ("Loyalty points used"). Cash short / excess at day end is its own
  account. Opening balances of customers, suppliers, banks, loans and own ledgers go against
  "Opening balances" (capital).
- GSTR-3B: credit notes reduce the month's outward supplies; 0% lines on tax invoices are nil /
  exempt; bills without GST are non-GST supplies. Tax to pay uses IGST credit first, then CGST and
  SGST credit, as the portal does. Reverse charge, imports and cess are not covered.
- GSTR-2B: matched by supplier GSTIN and bill number (letters and digits only, zeros after letters
  ignored); tax within ₹1 counts as matched; "entered, not in 2B" looks at the 2B's month.
- Journals and own ledgers are owner-only; the accountant login sees them; older phones (before
  this update) don't receive them.

#### Release 10 — government links and data (built 27 Nov 2026, auto mode)

| Step | Scope | Status |
|---|---|---|
| R10.1 E-invoice, e-way bill | IRP schema 1.1 e-invoice JSON from a saved B2B tax invoice; IRN, ack and signed QR through the store's GSP (server, off until EINVOICE_* keys are set); cancel IRN; IRN and QR on the PDF; e-way bill bulk-upload JSON (works today, no GSP needed); warning above ₹50,000 | Done (IRN needs the client's GSP account) |
| R10.2 Backup and restore | One-tap file with everything in the store (share to Google Drive / WhatsApp / save); restore into the same store: missing, deleted and older records come back, newer work stays | Done |
| R10.3 Tally import | Tally masters XML (sundry debtors, sundry creditors, stock items with opening balances, stock, GST and HSN) through the usual import preview | Done |
| R10.4 Field sales | Check in at a customer with the phone's location (only at check-in), then take an order, collect money or note why not; owner sees everyone's day with map links; Field visits report | Done |
| Vyapar backup import | Vyapar's own backup file (.vyb) is a closed format; its Excel exports of items and parties already import (R3.2) | Not built (Excel route instead) |

R10 decisions (defaults):
- GSPs differ: the server adapter posts the IRP JSON to EINVOICE_API_URL + /einvoice/generate (and
  /cancel) with client id / secret, user, password and GSTIN in headers, and reads Irn, AckNo, AckDt,
  SignedQRCode from the usual places in the answer. Once the client picks a GSP, check its
  documentation and adjust paths / headers if they differ. Only the owner gets an IRN.
- E-invoice needs: store GSTIN and PIN, buyer GSTIN and PIN, HSN on every line; the app lists what is
  missing. Units map to GST's UQC codes (others → OTH). Credit notes as CRN are built but the button is
  on invoices first.
- E-way bill: one invoice per file, road transport by default; vehicle number or transporter ID is
  required; distance is the user's figure (the portal checks it).
- Backup is JSON (photos included, so it can be large); restore never deletes anything.
- Field visits: a new synced table (older phones don't get it); staff see their own visits, the owner
  sees all; location only when checking in, never in the background; Android asks for location the
  first time.

#### Release 11 — features for particular kinds of shop (planned 26 Nov 2026)
Found by asking what retailers need that neither ApnaGalla nor the Vyapar list has. Design-first.

| Shop | Features |
|---|---|
| Fruit and vegetable | **Today's rates** (all prices in one screen each morning, rate card to WhatsApp); **mandi purchase bills** (commission %, market fee, labour, transport into cost per kg); **wastage** (daily entry, wastage report, margin after wastage); **crates and containers** (given and taken, deposit, how many are out); **sell by amount** (₹20 of dhaniya → quantity); **daily delivery, weekly / monthly bill** for hotels and canteens |
| Furniture | **Instalments run by the shop** (plan, due dates, reminders, missed payments); **booked stock** (sold, waiting for delivery, can't be sold twice; showroom piece vs warehouse); **delivery and fitting** (slot, crew, charge by distance and floor); **made-to-order details** (wood, fabric, polish, size, drawing for the carpenter); **buying back old furniture** as part payment |
| Most shops | **Contractor accounts by site** (khata and statement per site); **supplier schemes** (free goods, rate difference, target bonus: what is due from the distributor); **orders from WhatsApp messages and voice notes** read into a draft bill; **rentals** (deposit, return date, late and damage charges); **gift vouchers**; **festival reorder** (what sold last Diwali); **tiles and paint quantities** (area → boxes, wall area → litres) |
| Own module each | **Jewellery** (gold rate of the day, purity, making charges, wastage %, old gold exchange); **bakery and sweets** (recipes using raw material, same-day expiry); **pharmacy** (on top of R8 batch / expiry: Schedule H register, prescription details) |

Built 27 Nov 2026 in auto mode:

| Step | Scope | Status |
|---|---|---|
| R11.1 Fruit and vegetable | Today's rates (all prices in one list, price history kept) and rate card to WhatsApp; sell by amount on any line; daily wastage entry and Wastage report (cost, margin after wastage); mandi charges on purchases (commission %, market fee %, labour, transport, spread into cost); crates and containers per customer / supplier with deposits; one bill for many delivery challans | Done |
| R11.2 Furniture | Instalments run by the shop (plan on a saved bill, schedule paid / due / late); booked stock from open sales orders (shown on the item, warning when selling into it); delivery slot and floor; old item taken back as part payment (buy-back); made-to-order details stay on job orders (measurements, notes, photos) | Done |
| R11.3 Most shops | Contractor sites (site on the bill, pending per site, statement per site); supplier schemes with progress from purchases; orders from WhatsApp messages (and voice through the keyboard mic) read by Claude into a draft order or bill; rentals (deposit on account, rent bill on return, late list, WhatsApp reminder); gift vouchers (sell, use on bills, in the books); festival reorder report; area → quantity for tiles and paint | Done |
| R11.4 Trade modules | Jewellery (day's gold / silver rate, price from weight × purity + wastage + making + stones, old gold calculator); bakery and sweets (recipes, "made today" adds goods and uses raw material, cost per piece); pharmacy (Schedule H / H1 / X on items, prescription on the bill, register report; batch / expiry from R8) | Done |

R11 decisions (defaults):
- Wastage is a stock entry with reason "Wastage"; the report also counts expired and damaged stock.
- One bill for challans copies every challan line (with its challan number and date) and marks the
  challans billed; it doesn't take stock out again.
- Instalments: equal parts after the down payment, monthly from the first date; payments on the
  bill fill them in order; no interest is added (the shop can raise the price instead).
- Booked stock = what open sales orders still have to deliver; it only warns, never blocks.
- Buy-back, gift voucher and loyalty points are payment modes that never touch the cash book; in the
  books buy-back is a purchase and voucher sales are a liability until used.
- Rentals need a saved customer; the deposit is money on their account, used on the rent bill with
  "Use advance"; rent = days × rate per day × qty (at least one day).
- Message orders: Claude only reads the text; matching to the shop's items happens on the phone; items
  not found stay as free lines to price. Voice works through the phone keyboard's mic (Claude can't
  take audio).
- Jewellery GST comes from the item's GST rate (set 3% for gold and silver); the line's price is
  worked out before GST and shown with its details on the bill.
- Recipes are owner-only; anyone who bills can record "made today"; stock may go below zero (a
  warning lists the short raw material).

### Releases 12–15 — ahead of Vyapar, Khatabook and Refrens (4 Dec 2026, auto mode: built in order, defaults decided here)
From the product plan doc "ApnaGalla — Product Plan to Lead the Market" (57 open requirements; IDs
below are that doc's). Each release ships only after the one before it is deployed and sanity-tested.
**Needs you** marks work that can't finish without an account, data or decision from the owner;
the app side is built anyway and switches on when that arrives.

| Release | What it adds | Needs you |
|---|---|---|
| **R12 Play Store launch** (P0) | **Delete my account** in the app and at /delete-account (X1); privacy policy with real owner details (X2); **WhatsApp support** button in Help (O1); Help screen with a video per task, Hindi first (O2); **quick start** after sign-up: business type → printer test → first item → first bill, time to first bill recorded (O3); ready product lists for **pharmacy** and **FMCG brands** (O4); **top sellers and favourites** tap grid from the shop's own sales, pin/unpin (B1); plan payment by Razorpay / UPI link switched on | Owner name, address, grievance officer, support email; support WhatsApp number; the help videos (we ship the screen with slots); Razorpay live keys |
| **R13 Win the counter** (P1) | **Keyboard billing** on a computer: wide two-pane layout, F2 new bill, F8 pay, Tab through lines, Enter adds (B7); **UPI auto-match**: Android reads UPI app / soundbox / bank notifications (with permission), matches amount + time to open bills and khata, shop taps to confirm (K4); **Hindi voice billing** and voice udhaar: speak, Claude turns it into lines (A1); **bill link** and **ledger link** customers open in a browser and pay by UPI (D4, K3); **ageing** buckets 0–30 / 31–60 / 61–90 / 90+ (R2); **CA pack**: one tap makes GSTR-1 JSON, 3B, registers and Tally file as a zip to share (G4); **morning summary** to the owner as a phone alert, WhatsApp when the API is ready (A4); app lock on the web app (X4); data on the phone encrypted (X10); web app checked and fixed to work offline on a computer (X7) | GSP partner and keys for e-invoice and e-way bill API (G2, G3: built against the partner's sandbox) |
| **R14 Every trade, every channel** (P1) | Kirana monthly-ration customers (T3); pharmacy salt search, prescription photo, near-expiry alerts (T4); garments exchange-first returns and season markdowns (T5); warranty by IMEI with reminder (T6); wholesale salesman order booking with beat lists (T7); client quote approval link and project reports (T8); recurring invoices (D3); a PDF design per trade (D5); price lists per customer group (I3); central prices across stores (M2); stock transfer "in transit" (M6); 4th-store price and paid add-ons (M3, M5); reorder suggestions (A3); ask in plain words, Hindi or English (A2); accessibility: large text, high contrast (X6); 5 more languages (X3) | Prices for extra stores and add-ons; WhatsApp Business API account for broadcasts (C2) and SMS DLT templates (K2); native-speaker review of the 5 new languages |
| **R15 Expansion** (P2) | Customer display (B8); cash drawer and live scale (H1); multi-currency (D6); payment links for customers (K5); add item from a product photo (I4); bank statement import and reconciliation (R3); staff targets and incentives (M4); lead tracking (C4); restaurant tables and KOT (T1) then Swiggy / Zomato import (T2); open API and webhooks (X5); phones without Google Play Services (X9) | GSP filing (G5), ONDC (C3), Shopify (C5), Swiggy / Zomato (T2), loan and insurance partners (F1): each needs a partner agreement; iPhone app (X8) needs an Apple developer account; ISO 27001 (X11) needs an auditor |

#### R12 decisions (auto mode)
- **Delete my account** (X1): More → Delete my account (type DELETE) and the public page /delete-account (phone + OTP), the link Play Console asks for. Stores the user owns are emptied: bills, items, khata, team, invites, exports and history go; the store row stays as "Deleted store", suspended, so its plan payments and ApnaGalla's GST invoices stay as tax records (8 years). Staff memberships elsewhere end. The number becomes free: signing in again starts a new, empty account. Copies on a phone stay until the app is removed (said in the policy).
- **Privacy policy** (X2): owner name, address, support email and Grievance Officer come from APNAGALLA_LEGAL_NAME, APNAGALLA_ADDRESS, APNAGALLA_SUPPORT_EMAIL, APNAGALLA_GRIEVANCE_OFFICER; any not set shows as a highlighted blank, so the page is never silently wrong.
- **Help and support** (O1, O2): More → Help and support. WhatsApp + Call when APNAGALLA_SUPPORT_PHONE is set (the message carries store name and app version), else Email. Ten short guides; each shows a "Watch the video" button once its link is in APNAGALLA_HELP_VIDEOS (JSON, topic id → https link). Served by public GET /v1/app-config, cached on the phone for offline.
- **Quick start** (O3): a Home card for the owner of a real (not sample) store with no bills yet, after the product list is chosen: kind of shop → items → printer → first bill; ticks itself, hide-able per store. Admin → Stores shows "First bill: N after sign-up".
- **Product lists** (O4): new Medical store (pharmacy) section, 250 common OTC/generic items (medicines HSN 3004 at 5%, a few marked "Check rate"; prescription items noted). FMCG brands were already in the kirana list.
- **Top sellers and favourites** (B1): the quick buttons on New sale are favourites first, then items on the most saved bills in the last 30 days, then A–Z, 12 at most. "Favourite on New sale" toggle on the item screen (syncs with the item).
- **Plan payment**: already switches itself: Razorpay checkout once RAZORPAY_KEY_ID/SECRET are set, the UPI QR (APNAGALLA_UPI_ID) until then. No change.

#### R13 decisions (auto mode)
- **Keyboard billing** (B7): on a screen 1024 px or wider, New sale shows search and quick buttons on the left and the bill on the right. F2 holds the bill and starts a new one, F4 goes to search, F8 opens Pay, Esc clears the search, and Enter adds the top match. "3*rice" or "2.5 x sugar" adds that quantity. Search also matches the medicine salt.
- **UPI match** (K4): Android only, with the user's permission. A notification listener keeps the last 50 "money received" messages from UPI apps, soundboxes and banks on the phone; nothing is sent anywhere. More → UPI received shows each one with the open bills and khata balances of the same amount (closest date and matching payer name first), and the shop taps to confirm; a UPI reference already recorded is skipped. On the web, or without permission, the shop pastes the SMS text instead.
- **Voice billing** (A1): the mic on New sale uses the browser's or phone's speech recognition. Claude reads the text when the AI key is set (the R11 read-order path); otherwise an on-phone parser handles Hindi and English numbers and units. Matched lines go on the bill for the shop to check.
- **Bill, ledger and quote links** (D4, K3, T8): a snapshot is saved on the server and opened at /p/(token) without a login, with a UPI pay button (amount filled in). Each bill or customer keeps one link, refreshed on each share. Quote links have an Accept button; the open estimate is then marked accepted on the next look.
- **Ageing** (R2): a report with buckets 0–30, 31–60, 61–90 and 90+ days. Loose payments are set against the oldest bills first (FIFO), and the opening balance counts as the oldest.
- **CA pack** (G4): GSTR-1 screen → "CA pack (zip)". It holds the GSTR-1 JSON and check sheet, 3B, the sales and purchase registers, HSN, the GST summary, the Tally XML and a Read me. The zip writer is our own (stored, no new library).
- **Morning summary** (A4): a phone alert at the morning alert time (on by default, can be switched off in Alerts) with yesterday's sales and bill count and the total to collect. WhatsApp delivery waits for the WhatsApp Business API (C2).
- **App lock on the web** (X4): the PIN lock now works in the browser too; fingerprint is phone-only.
- **Data protection** (X10): the phone's data relies on Android file-based encryption (on by default since Android 10). Full backups can be locked with a password (AES-GCM, PBKDF2 200k).
- **Offline web** (X7): a service worker caches the app's files. Pages load from the network first, with the /app shell as fallback. The API, links, the store page, the marketing page and the legal pages are never cached.
- **E-way bill** (G3): the bill's e-invoice panel has "Get it online" through the same GSP provider as e-invoice. It switches on when the GSP keys are set.

#### R14 decisions (auto mode)
- **5 more languages** (X3): Marathi, Bengali, Tamil, Telugu and Kannada, with every screen phrase translated by machine. **Needs a native-speaker review** before we advertise them. Amount in words on bills stays in English for these five (Hindi, Gujarati and Punjabi have their own).
- **Accessibility** (X6): More → Text size (100 / 115 / 130 %) and High contrast, saved per phone.
- **Kirana ration** (T3): on the customer screen, "Save last bill as monthly list" and "Bill monthly list" (a draft at today's prices).
- **Pharmacy** (T4): a salt / composition field on the item that sale search matches; an alert for batches expiring within 30 days; a bill with prescription details asks for a photo of the prescription.
- **Garments** (T5): an "Exchange only" setting means only the owner can refund money; staff give exchange or credit. Season markdowns use the existing Offers (category %, from–to dates).
- **Warranty** (T6): a "Warranties ending" report and an alert 30 days before a sold IMEI's warranty ends.
- **Beats** (T7): a customer has a beat or route. Plan visits filters by beat and repeats the plan weekly for 1, 4 or 8 weeks. Order booking from visits already existed.
- **Projects** (T8): a project report groups bills by site or project, alongside the quote links.
- **Recurring bills** (D3): bill menu → Repeat monthly or weekly. Home shows "N repeat bills due" and makes them in one tap. Each date is made once.
- **Design per trade** (D5): seven ready designs (kirana, medical, garments, electronics, hardware, wholesale, services) as chips on the Design screen.
- **Group prices** (I3): already there (price levels by customer type, and per-customer prices).
- **Central prices** (M2): an owner of two or more stores sends this store's prices and MRPs to the stores they pick (Bulk price → "Same prices in my other stores"). Items are matched by barcode, then by name, and pushed through sync.
- **In transit** (M6): a transfer leaves stock at once and arrives only when the other store taps Receive ("On the way" on the Transfer screen).
- **Extra stores and add-ons** (M3, M5): an inactive, unpriced "extra store" plan is seeded for the admin to price. Paid add-ons are **deferred** until we decide which features to sell and at what price.
- **Reorder suggestions** (A3): already there (Low stock uses sales speed and makes a purchase order).
- **Ask in plain words** (A2): the Reports search also takes questions ("aaj kitni bikri hui", "last month profit", "kis ka udhaar baaki hai"). They are matched on the phone, offline, to a report and period, with no AI call.

#### R15 decisions (auto mode)
- **Customer display** (B8): More → Customer display opens a big-text screen that follows the bill on the same computer, through a BroadcastChannel. Open it in a second window and move it to the screen facing the customer. A second device as the display is later work.
- **Cash drawer** (H1): Printer settings → "Open the cash drawer after each receipt". It sends ESC p 0 25 250 to a drawer plugged into the receipt printer, and there is an "Open the drawer now" button. **Live scale** over Bluetooth or USB is deferred, because every scale speaks differently; label-printing scales (weight or price in the barcode) already work.
- **Multi-currency** (D6): an invoice or estimate can also show its total in USD, EUR, GBP, AED, SAR, SGD, AUD, CAD, NPR, BDT or LKR at a rate the shop enters. Amounts and GST stay in ₹, as GST law requires.
- **Payment links** (K5): the bill and ledger links (R13) are the payment links: UPI with the amount filled in, at no cost. Card or netbanking links need each store's own Razorpay account; deferred until a partner model is chosen. ApnaGalla does not collect customers' money for stores.
- **Item from a photo** (I4): New item → "Fill from a photo of the pack". Claude reads the name, MRP, barcode, likely HSN and GST, and the photo is kept as the item photo. Reads count against the day's scan limit, and the button shows only when the AI key is set.
- **Bank statement match** (R3): Bank book → "Match with the bank statement". The bank's CSV or Excel file is matched to the app's entries by the same amount within 3 days. It lists what is only in the bank (charges, interest, missing entries) and what is only in the app (uncleared cheques, wrong account). Nothing is changed automatically.
- **Staff targets** (M4): Team → Set target gives each login a monthly sales target and incentive %. Staff-wise sales then shows the target (pro-rated by days), % done, and incentive on net sales above the target.
- **Leads** (C4): a customer can be marked "Enquiry, not bought yet", with what they asked about and a follow-up date. Customers → Enquiries lists them and marks follow-ups due. Their first saved bill makes them a customer. This needed no new synced table.
- **Restaurant tables and KOT** (T1): a shop feature, "Tables and kitchen tickets", which is off by default. New sale gets a Table button and a KOT button. The KOT button prints only the lines not yet sent, in large type, and keeps the bill held for the table. Held chips show the table name.
- **Swiggy / Zomato** (T2): with the Tables feature on, More → Swiggy / Zomato orders imports the partner app's order report (CSV or Excel).
  - Each day becomes one bill to "Swiggy" or "Zomato" on khata, with no GST, because the platform pays it under section 9(5).
  - Commission and fees become an expense and are set off against that khata, so the payout settles the rest.
  - Days already imported are skipped.
  - A direct API needs a partner agreement.
- **Open API and webhooks** (X5): More → API and webhooks (owner).
  - **Keys:** up to 10, shown once, stored as a SHA-256 hash. GET /v1/open/{invoices|payments|items|customers}?from&to&limit&offset reads with the header "Authorization: Bearer (key)"; drafts and purchase prices are never sent.
  - **Webhooks:** up to 5, public https addresses only. Each POST is signed in the x-apnagalla-signature header as t=(unix time),v1=(HMAC-SHA256 of "t.body" with the secret). They send saved bills, payments, customers and items after each sync, with a 5 s timeout, and record the last status.
- **Phones without Google Play Services** (X9): the Android app uses no Play Services (no Firebase or ML Kit), so it runs on such phones as is. What is left is distribution: **the owner uploads the signed APK** for a download page, or lists the app on another store.

#### R16 decisions (4 Dec 2026: no Google services, APK download)
- **No Firebase.** Nothing a shop needs every day may depend on Google. Phone notices are not instant; they come from a background check:
  - **How it works:** after sign-in, the Android app gets a read-only device key (POST /v1/me/devices; only a hash is stored). Android's own JobScheduler (NoticeJob, no Google library) calls GET /v1/notices with it about every 15 minutes when online, and shows new items as notifications. Battery-saving can stretch this at night, which is fine for shops.
  - **What it reports:**
    - a new online-store order (everyone in the store)
    - a quote accepted on its link (owners)
    - stock sent from another store, one notice per transfer (everyone)
    - the plan ending in 7, 3, 1 or 0 days (owners)
  - **Language:** Hindi or English, in the phone's app language.
  - **Signing out:** stops the job and revokes the key. A removed or paused member gets nothing.
  - **Alerts the phone already worked out itself** (low stock, dues, morning summary, expiry) stay as they were.
  - **Later, if shops miss orders:** WhatsApp for new online orders.
- **Voice billing is off by default:** it is now a shop feature in Invoice settings → Shop features, because it uses the phone's (usually Google's) speech service and is mainly a demo and marketing feature.
- **APK download:** apnagalla.srijanlabs.in/download.
  - **Hosting:** the file is kept in our own database (not GitHub) and served at /v1/app/apnagalla.apk, at most 20 downloads an hour per address. The newest three uploads are kept.
  - **Uploading:** Admin console → App download, where you pick the signed release APK and give a version.
  - **The page:** Hindi and English install steps and the SHA-256. It is linked from the marketing page footer and Help → "Install on a phone without the Play Store".
- **The GitHub repository can be made private:** nothing reads the code from GitHub except Railway's deploy, which keeps working through its GitHub app.

#### R17 look (4 Dec 2026: the owner's four screen designs)
- **Home:** the store's badge (logo, or its two letters), name, the date and who is signed in; a green **Synced** pill. The day-end card (Store is closed / day not closed / closing time) with one dark button sits on top, then a big **New sale** bar, then New invoice / estimate / expense tiles. Today's sales is one big card with Cash, UPI and On credit under it; urgent deliveries is a full-width row.
- **New sale:** the customer pill (Walk-in) is in the header; a grey search box with a green scan button; **Quick add** chips; the cart shows "Cart · n items" with Clear, one card per line (letters tile, price per unit, − qty +, Edit price); the bottom bar is Hold and a big Pay button. Discount, coupon and credit-note chips sit under the cart, so the search box never jumps.
- **New invoice:** a blue line when the store is not GST-registered (Change opens Business profile); BILL TO and ITEMS labels; a dashed Select customer card; an empty-items card with Add item and Scan; the folds come before the totals card.
- **PIN:** the store's badge, "Welcome back", dots and a big keypad (fingerprint key when it is on). A new PIN remembers its length, so the app unlocks on the last digit; a PIN set before this shows an Unlock button.
- **Everywhere:** a slightly deeper green, flat headers, rounded white cards, and a soft pill behind the open tab's icon. The App lock page's PIN label no longer spreads over the button.
- **The four main tabs (part 2):** a big bold title with the search box (and tabs or buttons) on the header's white.
  - **More:** a card with you (Profile opens Business profile) and the current store (switch or add). Each group is a card under a small heading, with green icon tiles. "Turn on more features" is a dark card after Sell.
  - **Customers:** Import contacts, Reminders and ⋯ under the search. "All customers · n" with a sort switch (A–Z or most due). A card per customer with call and WhatsApp buttons and any amount pending. "Bring in your regulars" (import from the phone) shows while a shop has fewer than 10 customers. An "Add customer" button.
  - **Invoices:** Invoices / Estimates / Returns as a grey track. Search plus a filter button (dates, customer and kind open under it). Status pills with counts (All, Unpaid, Overdue, Paid, Draft). Collected and Outstanding cards. Bills grouped by day with the day's count and total. An overdue bill shows "Due 3 Dec · 1 day late" with Send reminder (WhatsApp, the shop's reminder text).
  - **Items:** Tools as a rounded button, search plus a scan button, pills with counts (All, Negative stock, Low on stock, categories). A red card says how many items are below zero, with Fix stock (opens the item's stock, or filters when several). A card per item with its letters or photo, price and a stock pill (red when below zero or low).
- Labels are in English and Hindi; the other languages show English for the new labels until they are translated.

#### R18 AI credits and ApnaGalla team roles (built 4 Dec 2026; design in docs/ai-credits-design.md)
- **AI is charged by what it really cost.** Every AI use (bill scan, paper sale bill, product photo, message order, voice) goes through one gate on the server: AI status → staff limit → spike guard → consent → balance → the AI call → cost from its token usage → credits taken in one transaction. ₹2 of cost = 1 credit, at least ½. Failed or refused calls cost nothing.
- **Credits belong to the owner's account**, shared by all their stores. Used in this order: this month's free credits (50 per Dukan Pro package, 10 per Dukan; they end at month end), then credits given by ApnaGalla (5 welcome credits once), then bought credits (never end).
- **Shadow mode first.** Credits are off until Admin → AI settings → "Charge credits" is switched on. Until then every use is recorded with what it would have cost, nothing is charged, and the plan's old daily scan cap still applies.
- **Proof per use** (ai_calls): who, role, phone, session, app version, IP, time, model, tokens, ₹ cost, credits, Anthropic request id, what it produced. The photo or text sent is kept 30 days (in the database, ai_inputs) only when that login agreed; it is deleted hourly once past 30 days.
- **Consent** per login at its 3rd use or past 4 credits (whichever first); asked again when the price, wording version or monthly credits change. Uses before consent come only from free and given credits.
- **Spike guard** (pauses the account and tells owners): more than 30 credits in an hour, more than 3× the 14-day usual with at least 20 today, or 10 uses in 5 minutes. An owner's "Yes, it was us" resumes it and skips that rule for the rest of the day. Staff cannot resume.
- **In the app:** a credit line under each AI button; More → AI credits (balance, history with the kept photo, keep-input setting, staff limits for the owner). Recharge (25 / 50 / 125 or more, ₹4 + GST each) is on the web only; the Android app shows no prices. Each recharge gets a GST invoice with the store's GSTIN. More → Plan shows the owner's whole account (packages, stores covered, a message for a store past the covered number).
- **Admin team roles:** Owner (ADMIN_PHONES), Admin, Support, Commercial, Sales, Operations, Viewer; added by phone in Admin → Team, sign in by OTP on the web, signed out after 12 hours. Every admin route checks its permission; every admin change is logged in admin_actions (Admin → Activity). Sales see only their own sellers (partner code or stores they created) with masked phone numbers.
- **Credits added by ApnaGalla** (fault fix, goodwill, promotion, support testing ≤10 once per seller, paid offline with a GST invoice) are always logged with who and why; above a role's limit they wait for approval (Admin → Credits).
- **To go live:** deploy (credits stay off) → set `ANTHROPIC_API_KEY` and `SCAN_MODEL` on Railway → watch Admin → Sellers and AI for a week → switch credits on → build the new APK.

### Two Android builds

Play Protect in India blocks an app installed from a website if it can read notifications. So `npm.cmd run android:release` (with JAVA_HOME set to Android Studio's jbr) now makes two files:

- **For the Play Store:** `app/android/app/build/outputs/bundle/playRelease/app-play-release.aab`, with UPI auto-match.
- **For the website download (Admin → App download):** `app/android/app/build/outputs/apk/web/release/app-web-release.apk`. It leaves out the UPI notification listener; the UPI received screen hides "Allow notification access" and shops paste UPI messages instead.

### R19: desktop website, customer profile, personal coupons, wishes (built 4 Dec 2026, not deployed)

**Desktop layout** (website only, screens 1024 px and wider; phones and the Android app unchanged)
- Left menu in place of the bottom tabs: logo, store switcher, New sale (key N), Sell / Stock and money / Account. Key / jumps to the page's search box.
- Pages centred (1180 px; Home 1400 px). Invoices, estimates, customers and items show as tables. The invoice/estimate editor has two columns: items on the left, date and totals on the right.
- Home: four figures (today, cash, month with % vs last month, profit or to collect), then cards: wishes today, payments to collect (with Remind), deliveries next 3 days, estimates waiting, GST this month (GSTR-1 by the 11th, GSTR-3B by the 20th; needs the GSTIN), expiring in 30 days, not selling 60+ days, regulars who stopped coming, monthly lists due, recent bills, 7-day chart, low stock with daily rate, to pay suppliers, top items. Optional: cheques, jobs, staff sales today, busy hours, monthly sales target.
- **Customise Home**: tick cards, move up/down, reset; saved per login on that computer. Staff without cost access never see GST, not-selling or supplier cards; staff sales and target are owner only.
- Not done yet: the side detail panel next to a table row (a row opens the full page instead).

**Customer profile**
- Birthday and anniversary (day + month, year optional), gender (incl. prefer not to say), language for messages, tags, shop-only notes, under-18 flag.
- Permission for offers and wishes: WhatsApp and/or SMS, with the date and who recorded it. Under 18 or no mobile number: never messaged.
- Customer page → Profile tab: these details, figures from their bills (bills, total, average, first/last, how often they come, what they buy most) and their personal coupons.

**Coupons (launch scope agreed with the owner)**
- Two kinds only: generic (one time or many times, chosen when made) and personal. Group coupons come in the next version.
- Personal: made from the customer's page (owner only), one customer with a mobile number, always one use, random code like ANITA-7KQ2, works only on that customer's bill (changing the customer takes it off). Sent with one tap on WhatsApp when the customer agreed.
- Online: the server checks the coupon and holds it for that bill for 10 minutes (`POST /coupons/hold`, `/coupons/release`, table `coupon_holds`, migration 0015). A saved bill counts as the use; a cancelled bill frees it. One coupon per bill. The bill records who applied it.
- Offline, or no answer in 3 seconds: the coupon is taken and marked "not checked"; the owner's device asks the server again once online and marks the bill if the coupon was used elsewhere (nothing is undone).
- When the customer is chosen at billing, their unused personal coupons show as a one-tap chip.

**Birthday and anniversary wishes** (More → Birthday and anniversary wishes)
- Seller chooses how they go: **One tap** (a list on Home each morning; Send opens WhatsApp with the message ready) or **Automatic** (shown as "coming soon": needs WhatsApp Business API or DLT SMS).
- Own birthday and anniversary messages with {name} and {store}; optional gift coupon (₹ or %, minimum bill, valid days), made as a personal coupon for each wish (owner's device).
- Only customers who agreed, never under 18; each wish once a year.

## 11. Your action items (can run in parallel with the build)
- [ ] Start **TRAI DLT registration** with an SMS provider (business entity, sender ID, OTP template). Takes days to weeks; until it's done, OTP runs in test mode.
- [ ] Create a **Google Play developer account**.
- [ ] Sign up for **Railway**.
- [ ] Get an API key for the **free AI vision tier**.
- [ ] Choose an **app name** (and a domain for the web app and privacy policy, optional).

## 12. Risks
- **DLT approval delay:** affects only real SMS sending, not development.
- **Free AI tier limits or terms change:** the adapter makes switching providers a settings change.
- **Number gaps or out-of-order numbers when offline:** accepted; blocks kept small.
- **Losing data that hasn't synced yet** (phone lost or app uninstalled while offline): there's a "last synced" indicator, and the app warns before logout if anything is still unsynced.

R1.6 decisions (25 Nov 2026) and gaps:
- Thermal receipts are drawn on the phone and sent as a picture (ESC/POS raster), so all four
  scripts, the logo and the UPI QR print on cheap printers without Indian fonts. 58 mm (384 dots)
  or 80 mm (576 dots). Classic Bluetooth (paired printers, our own Android plugin) and BLE
  (@capacitor-community/bluetooth-le). Printer, paper width, logo and auto-print after a counter
  sale are kept per phone (More → Printer). The web shows a receipt preview instead.
- Receipt language: one store default (Invoice settings → Printed receipts). PDFs stay English
  (our PDF library can't join Indian-script letters).
- App language: each person picks it (More → Language); English text is the key (src/lib/i18n.ts,
  src/i18n/{hi,gu,pa}.json). 777 phrases translated by Claude; a native speaker should review
  docs/translations-review.csv (also the number words in shared/src/langs.ts). Corrections come
  back with `node scripts/i18n.mjs import FILE.csv` (placeholders are checked).
- Not yet: text sent to customers on WhatsApp / share stays English; Indian-language PDFs;
  printing untested on real printers.

R1.7 decisions (25 Nov 2026) and gaps:
- ApnaGalla admins are the phone numbers in the server variable `ADMIN_PHONES`, web only
  (/admin): list and search stores, create a store for an owner's number, suspend / reactivate
  (everyone in the store is blocked at once; the app shows "Store suspended"), and each store's
  audit log (team changes, voids, refunds, cancelled or edited bills, price and store changes).
- App lock (Android): 4–6 digit PIN plus optional fingerprint, asked on opening and after 5 minutes
  in the background; 5 wrong tries → verify with OTP (bills on the phone are kept). Optional for
  everyone, required for staff when the owner turns on Invoice settings → "Staff must lock the app".
- Login tokens are kept in Android's encrypted storage. Web sessions last 7 days of inactivity.
- Server: rate limit per login (600 requests a minute), security headers, only our own app
  origins in production, every store route tested against an outsider.
- Backups: Railway's daily / weekly / monthly Postgres backups plus point-in-time recovery.
  Restore steps and monitoring are in docs/operations.md (GitHub checks /health every 10 minutes).
- The Railway server and database run in US East (Virginia), not Singapore. Moving is possible later.
- Not yet: lock, fingerprint and secure storage untested on a real phone; `OTP_FIXED_CODE` must be
  removed before real users.
