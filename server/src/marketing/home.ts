import { FEATURE_LABEL, PLAN_MONTHS, type PlanDto, type PlanFeature } from '@invoice/shared';
import { featuresOf } from '../billing/billing';

/**
 * ApnaGalla's marketing page at the site's root (/). The web app itself opens at /app (and every
 * other app address). Prices come from the plans table, so the page always shows what the app sells.
 */

export interface HomePageInput {
  plans: PlanDto[];
  trialDays: number;
  trial: { bills: number; items: number; customers: number };
  supportPhone?: string | null;
  /** AI credits each plan gets a month, and the one-time welcome credits; null while AI credits are off. */
  ai?: { monthly: Record<string, number>; welcome: number } | null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

const ICON: Record<string, string> = {
  bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/>',
  whatsapp: '<path d="M4 20l1.3-3.8A8 8 0 1 1 8 19z"/><path d="M9 9.5c.3 2 2.5 4.3 4.5 4.6l1.2-1.2 1.8.8"/>',
  book: '<path d="M4 4h9a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3z"/><path d="M16 7h4v13h-4"/>',
  box: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
  store: '<path d="M4 9l1-5h14l1 5"/><path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5 11v9h14v-9"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  team: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.2A5 5 0 0 1 21 19"/>',
  scan: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 8v8M11 8v8M14 8v8M17 8v8"/>',
  lang: '<path d="M4 5h9M8.5 3v2M6 5c.5 3 3 6 6 7.5"/><path d="M11 5c-.8 3.2-3.4 6.2-6.5 7.5"/><path d="M13 21l4-9 4 9M14.5 18h5"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  ai: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  gift: '<rect x="3" y="9" width="18" height="4" rx="1"/><path d="M5 13v8h14v-8M12 9v12"/><path d="M12 9c-1.5-3-5-3.5-5-1.2C7 9 9.5 9 12 9zM12 9c1.5-3 5-3.5 5-1.2C17 9 14.5 9 12 9z"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
};
const icon = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name] ?? ''}</svg>`;

const FEATURES: { icon: string; title: string; text: string }[] = [
  { icon: 'bill', title: 'GST bills in seconds', text: 'Counter sale or full GST invoice, cash, UPI or udhaar. A UPI QR on every bill, as a PDF or a thermal receipt.' },
  { icon: 'wifi', title: 'Works without internet', text: 'Keep billing when the net is down. Everything syncs when you are back online.' },
  { icon: 'whatsapp', title: 'Share on WhatsApp', text: 'Send the bill as a PDF, and payment reminders to customers who owe you.' },
  { icon: 'ai', title: 'AI that saves typing', text: 'Photograph a supplier bill and it becomes a purchase entry. A WhatsApp or voice order becomes a draft bill.' },
  { icon: 'bell', title: 'Your shop every morning', text: 'A morning notification with yesterday’s sales, money to collect, low stock and payments due.' },
  { icon: 'book', title: 'Khata and udhaar', text: 'Who owes what, part payments, and a "To collect" list for the day.' },
  { icon: 'box', title: 'Stock and purchases', text: 'Stock goes down with each sale. Low-stock and expiry alerts, suppliers and purchase bills.' },
  { icon: 'scan', title: 'Barcode and product list', text: 'Scan with the phone camera, or pick from a ready list of thousands of products.' },
  { icon: 'gift', title: 'Wishes, coupons and loyalty', text: 'Birthday and anniversary wishes with a ready message, personal coupons, offers and loyalty points.' },
  { icon: 'store', title: 'Your own online store', text: 'A shop page with your items and prices. Customers order, you get it on the phone.' },
  { icon: 'chart', title: 'Reports and day-end', text: 'Sales, profit, GST summary and GSTR-1. Count the cash and close the day.' },
  { icon: 'team', title: 'Staff with permissions', text: 'Each staff member bills from their own phone, with their own bill series.' },
  { icon: 'laptop', title: 'Phone and computer', text: 'Bill at the counter on your phone, and see the books on a computer in the browser, always in sync.' },
  { icon: 'lang', title: 'In your language', text: 'Hindi, Gujarati, Punjabi, Marathi, Bangla, Tamil, Telugu, Kannada and English.' },
  { icon: 'shield', title: 'Your data is safe', text: 'Login with your phone number. Data is backed up on the server, never sold.' },
];

const SHOPS = ['Kirana and general store', 'Hardware and paints', 'Garments and footwear', 'Bakery and sweets', 'Fruits and vegetables', 'Mobile and electronics', 'Medical and pharmacy', 'Jewellery', 'Stationery and gifts', 'Wholesale and distribution', 'Repairs and service', 'Rentals'];

const FAQ: [string, string][] = [
  ['How do I get the Android app?', 'Open apnagalla.srijanlabs.in/download on your phone, tap Download and install it. It works on Android 7 and newer, also on phones without Google Play, and updates come from the same page. You can also use ApnaGalla in any browser. Google Play is coming soon.'],
  ['Do I need a computer?', 'No. ApnaGalla runs on an Android phone. Dukan Pro also lets you bill on a computer in the browser.'],
  ['What if the internet goes off?', 'You keep billing. Bills, payments and stock are saved on the phone and sync when the internet is back.'],
  ['Is my data safe if I lose my phone?', 'Yes. Everything is backed up on our server. Log in on a new phone with your number and it all comes back.'],
  ['Can my customers pay me by UPI?', 'Yes. Bills and payment reminders you send on WhatsApp carry a pay link. Your customer taps it and their UPI app opens with the exact amount filled in, or they scan the QR on that page. The money comes straight to your own UPI ID.'],
  ['Can I print barcode labels for my items?', 'Yes. Items → Tools → Labels shows how each label will look, with price and MRP, then prints an A4 sheet of 24 stickers or labels on a Bluetooth receipt printer. Scan them at the counter to bill faster.'],
  ['Are the bills GST compliant?', 'Yes: GSTIN, HSN, CGST/SGST or IGST, and GSTR-1 / GSTR-3B summaries for your CA.'],
  ['What happens after the free trial?', 'Your shop moves to the Free plan, with no loss of data. Upgrade to Dukan or Dukan Pro whenever you are ready.'],
  ['Which languages does it speak?', 'Hindi, Gujarati, Punjabi, Marathi, Bangla, Tamil, Telugu, Kannada and English. Each person picks their own language on their phone, and receipts print in the language you choose.'],
  ['How do I pay for a plan?', 'Online, from More → Plan in the app or on the website, with UPI, card or net banking. Your plan switches on as soon as the payment goes through, and the GST invoice is in the app.'],
  ['I have more than 3 shops. Can I use Dukan Pro?', 'Yes. Dukan Pro covers 3 of your shops, and you can add more shops at a special price. Message us and we set it up.'],
];

export function homePage(input: HomePageInput): string {
  const year = new Date().getFullYear();
  const free = input.plans.find((p) => p.id === 'free');
  const paid = input.plans.filter((p) => p.id !== 'free' && Object.values(p.prices ?? {}).some((v) => (v ?? 0) > 0));
  const wa = input.supportPhone ? input.supportPhone.replace(/\D/g, '') : '';
  const waNumber = wa.length === 10 ? `91${wa}` : wa;
  const waLink = (text: string) => (waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}` : '/app');
  const months = PLAN_MONTHS.filter((m) => paid.some((p) => (p.prices?.[String(m)] ?? 0) > 0));
  const defaultMonths = months.includes(12) ? 12 : (months[0] ?? 12);

  const freeLines = [
    free?.limits.billsPerMonth != null ? `${free.limits.billsPerMonth} bills a month` : 'Bills every month',
    free?.limits.items != null ? `Up to ${free.limits.items} items and ${free.limits.customers ?? 0} customers` : 'Items and customers',
    'GST bills, khata, stock and reports',
    'Works offline, WhatsApp sharing',
    ...(input.ai?.welcome ? [`${input.ai.welcome} AI credits to try`] : []),
    '"Made with ApnaGalla" on bills',
  ];
  const linesOf = (p: PlanDto, prev: PlanFeature[]): string[] => {
    const f = featuresOf(p.limits);
    const extra = f.filter((x) => !prev.includes(x)).map((x) => FEATURE_LABEL[x]);
    const staff = p.limits.staff ?? 0;
    const stores = p.limits.stores ?? 1;
    return [
      prev.length ? `Everything in ${esc(paid[0]!.name)}, plus:` : 'Unlimited bills, items and customers',
      ...(prev.length ? [] : ['No ApnaGalla mark on your bills']),
      ...extra.map(esc),
      `${staff} staff login${staff === 1 ? '' : 's'}`,
      ...(stores > 1 ? [`Covers ${stores} of your shops, more at a special price`] : []),
      ...(input.ai?.monthly[p.id] ? [`${input.ai.monthly[p.id]} AI credits every month`] : []),
    ];
  };

  const planCards = paid
    .map((p, i) => {
      const lines = linesOf(p, i === 0 ? [] : featuresOf(paid[0]!.limits));
      const priceData = months.map((m) => `data-p${m}="${p.prices?.[String(m)] ?? 0}"`).join(' ');
      const pro = i === paid.length - 1 && paid.length > 1;
      return `<article class="plan${pro ? ' pro' : ''}" ${priceData}>
  ${pro ? '<span class="badge">Most features</span>' : ''}
  <h3>${esc(p.name)}</h3>
  <p class="price"><span class="amt">${rupees(p.prices?.[String(defaultMonths)] ?? 0)}</span> <span class="gst">+ GST</span></p>
  <p class="per">for <span class="mo">${defaultMonths}</span> months · <span class="pm">${rupees((p.prices?.[String(defaultMonths)] ?? 0) / defaultMonths)}</span> a month</p>
  <ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>
  <a class="btn ${pro ? 'solid' : 'line'}" href="${esc(waLink(`Hi, I want ApnaGalla ${p.name}.`))}"${waNumber ? ' target="_blank" rel="noopener"' : ''}>${waNumber ? `Get ${esc(p.name)}` : 'Start free trial'}</a>
</article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ApnaGalla: billing, khata and stock app for Indian shops</title>
<meta name="description" content="GST billing, khata (udhaar), stock, AI bill scan and an online store for your shop, on your Android phone and computer. Works without internet. In 9 Indian languages. Free ${input.trialDays}-day trial. A product of Srijan Labs.">
<meta property="og:title" content="ApnaGalla: billing app for your shop">
<meta property="og:description" content="GST bills, khata, stock and an online store on your phone. Works offline. Free ${input.trialDays}-day trial.">
<meta property="og:image" content="/icon-180.png">
<link rel="icon" href="/favicon.png">
<style>
:root{--g:#1f7a4d;--g2:#16603c;--gl:#e7f3ec;--ink:#17201b;--muted:#5b6660;--bg:#fbfcfa;--card:#fff;--line:#dce3de;--acc:#f2a516;--shadow:0 1px 2px rgba(0,0,0,.05),0 8px 24px rgba(20,60,40,.07)}
@media (prefers-color-scheme:dark){:root{--g:#4fb582;--g2:#6cc79a;--gl:#1b2a22;--ink:#e8ede9;--muted:#a3ada7;--bg:#0f1311;--card:#171c19;--line:#2a322d;--shadow:none}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,-apple-system,"Segoe UI","Nirmala UI",Roboto,sans-serif}
a{color:var(--g)}.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:12px 20px;border-radius:12px;font-weight:600;text-decoration:none;font-size:15px;border:1.5px solid var(--g);cursor:pointer}
.btn.solid{background:var(--g);color:#fff}.btn.solid:hover{background:var(--g2);border-color:var(--g2)}
.btn.line{background:transparent;color:var(--g)}.btn.line:hover{background:var(--gl)}
nav.top{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav.top .wrap{display:flex;align-items:center;gap:20px;height:64px}
.logo{display:flex;align-items:center;gap:10px;font-weight:800;font-size:20px;color:var(--ink);text-decoration:none}.logo img{width:32px;height:32px;border-radius:8px}
nav.top .links{display:flex;gap:20px;margin-left:auto;font-size:15px}nav.top .links a{color:var(--muted);text-decoration:none}nav.top .links a:hover{color:var(--ink)}
nav.top .btn{padding:8px 16px}
.hero{padding:64px 0 56px;background:radial-gradient(1000px 400px at 80% -10%,var(--gl),transparent)}
.hero .wrap{display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center}
.eyebrow{display:inline-block;background:var(--gl);color:var(--g);font-weight:700;font-size:13px;padding:5px 12px;border-radius:99px;letter-spacing:.2px}
h1{font-size:clamp(32px,5vw,52px);line-height:1.1;margin:16px 0;letter-spacing:-.5px}
h1 em{font-style:normal;color:var(--g)}
.lead{font-size:18px;color:var(--muted);max-width:540px;margin:0 0 28px}
.cta{display:flex;flex-wrap:wrap;gap:12px}.note{font-size:14px;color:var(--muted);margin-top:14px}
.phone{justify-self:center;width:280px;border-radius:36px;background:#101412;padding:12px;box-shadow:0 24px 60px rgba(20,60,40,.25)}
.screen{border-radius:26px;background:#f6f7f5;color:#17201b;overflow:hidden;font-size:13px}
.screen .bar{background:#1f7a4d;color:#fff;padding:16px 16px 14px;font-weight:700;font-size:15px}
.screen .bar small{display:block;font-weight:400;opacity:.85;font-size:12px}
.screen .tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:12px}
.screen .tile{background:#fff;border-radius:12px;padding:10px;border:1px solid #e3e8e4}.screen .tile b{display:block;font-size:16px}.screen .tile span{color:#5b6660;font-size:11px}
.screen .row{display:flex;justify-content:space-between;background:#fff;margin:0 12px 6px;padding:9px 12px;border-radius:10px;border:1px solid #e3e8e4}
.screen .row i{font-style:normal;font-size:10px;font-weight:700;padding:1px 7px;border-radius:99px;background:#d6f3e1;color:#1f7a4d}
.screen .row i.u{background:#fde8cc;color:#8a4b00}
.screen .sale{margin:10px 12px 14px;background:#1f7a4d;color:#fff;text-align:center;padding:11px;border-radius:12px;font-weight:700}
section{padding:72px 0}section.alt{background:var(--card);border-block:1px solid var(--line)}
h2{font-size:clamp(26px,3.4vw,36px);line-height:1.2;margin:0 0 10px;letter-spacing:-.3px}
.sub{color:var(--muted);font-size:17px;margin:0 0 36px;max-width:640px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.feat{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px}
section.alt .feat{background:var(--bg)}
.feat svg{width:40px;height:40px;padding:8px;border-radius:12px;background:var(--gl);stroke:var(--g);fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.feat h3{font-size:17px;margin:12px 0 4px}.feat p{margin:0;color:var(--muted);font-size:15px}
.shops{display:flex;flex-wrap:wrap;gap:10px}.shops span{background:var(--card);border:1px solid var(--line);border-radius:99px;padding:8px 16px;font-size:15px}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;counter-reset:s}
.step{position:relative;padding:20px 20px 20px 68px;background:var(--bg);border:1px solid var(--line);border-radius:16px}
.step::before{counter-increment:s;content:counter(s);position:absolute;left:20px;top:20px;width:32px;height:32px;border-radius:99px;background:var(--g);color:#fff;font-weight:700;display:grid;place-items:center}
.step h3{margin:0 0 4px;font-size:17px}.step p{margin:0;color:var(--muted);font-size:15px}
.toggle{display:inline-flex;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:4px;margin-bottom:28px}
.toggle button{border:0;background:transparent;color:var(--muted);font:inherit;font-weight:600;padding:8px 18px;border-radius:9px;cursor:pointer}
.toggle button[aria-pressed=true]{background:var(--g);color:#fff}
.plans{display:grid;grid-template-columns:repeat(${paid.length + 1},1fr);gap:16px;align-items:start}
.plan{position:relative;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px;box-shadow:var(--shadow);display:flex;flex-direction:column}
.plan.pro{border:2px solid var(--g)}
.plan .badge{position:absolute;top:-12px;left:24px;background:var(--acc);color:#3a2600;font-size:12px;font-weight:700;padding:3px 10px;border-radius:99px}
.plan h3{margin:0;font-size:20px}.price{margin:12px 0 0}.price .amt{font-size:34px;font-weight:800;letter-spacing:-.5px}.price .gst{color:var(--muted);font-size:14px}
.per{margin:0 0 16px;color:var(--muted);font-size:14px}
.plan ul{list-style:none;padding:0;margin:0 0 22px;flex:1}.plan li{padding:6px 0 6px 26px;position:relative;font-size:15px;border-top:1px dashed var(--line)}
.plan li:first-child{border-top:0}.plan li::before{content:"";position:absolute;left:2px;top:12px;width:12px;height:7px;border-left:2px solid var(--g);border-bottom:2px solid var(--g);transform:rotate(-45deg)}
.trialbar{margin-top:20px;background:var(--gl);border-radius:14px;padding:14px 18px;font-size:15px}
details{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 20px;margin-bottom:10px}
section.alt details{background:var(--bg)}
summary{font-weight:600;cursor:pointer;list-style:none;display:flex;justify-content:space-between;gap:12px}summary::after{content:"+";color:var(--g);font-size:22px;line-height:1}
details[open] summary::after{content:"−"}details p{margin:10px 0 0;color:var(--muted)}
.contact{display:grid;grid-template-columns:1.2fr .8fr;gap:32px;align-items:center;background:var(--g);color:#fff;border-radius:24px;padding:40px}
.contact h2{color:#fff}.contact p{opacity:.9;margin:0}.contact .cta{justify-content:flex-end}
.contact .btn.solid{background:#fff;color:#1f7a4d;border-color:#fff}.contact .btn.line{color:#fff;border-color:rgba(255,255,255,.7)}.contact .btn.line:hover{background:rgba(255,255,255,.1)}
footer{padding:40px 0;color:var(--muted);font-size:14px}
footer .wrap{display:flex;flex-wrap:wrap;gap:16px 32px;justify-content:space-between;align-items:center}
footer .by{display:flex;align-items:center;gap:8px}footer .by a{font-weight:700;color:var(--ink);text-decoration:none}footer .by a:hover{color:var(--g)}
footer nav{display:flex;gap:20px}footer nav a{color:var(--muted)}
@media (max-width:900px){.hero .wrap{grid-template-columns:1fr}.phone{display:none}.grid,.steps{grid-template-columns:1fr 1fr}.plans{grid-template-columns:1fr}.contact{grid-template-columns:1fr;padding:28px}.contact .cta{justify-content:flex-start}nav.top .links{display:none}nav.top .btn{margin-left:auto}}
@media (max-width:560px){.grid,.steps{grid-template-columns:1fr}section{padding:56px 0}.hero{padding:40px 0}}
</style></head><body>
<nav class="top"><div class="wrap">
  <a class="logo" href="/"><img src="/icon-180.png" alt="">ApnaGalla</a>
  <div class="links"><a href="#features">Features</a><a href="#shops">Shops</a><a href="#pricing">Pricing</a><a href="#faq">FAQ</a><a href="#contact">Contact</a><a href="/download">Android app</a></div>
  <a class="btn line" href="/app">Log in</a>
</div></nav>

<header class="hero"><div class="wrap">
  <div>
    <span class="eyebrow">Made for Indian shops</span>
    <h1>Billing, khata and stock for your shop, <em>on your phone</em>.</h1>
    <p class="lead">Make GST bills, send them on WhatsApp, track udhaar and stock, scan supplier bills with AI, and get your own online store. In your language, and it keeps working when the internet doesn't.</p>
    <div class="cta"><a class="btn solid" href="/app">Start free trial</a><a class="btn line" href="/download">Download Android app</a><a class="btn line" href="#pricing">See prices</a></div>
    <p class="note">${input.trialDays} days free with every feature. No card needed. <a href="/download">Get the Android app (APK)</a> or use it in any browser. On Google Play soon.</p>
  </div>
  <div class="phone" aria-hidden="true"><div class="screen">
    <div class="bar">Sharma Kirana Store<small>Today · 1 Dec</small></div>
    <div class="tiles"><div class="tile"><span>Sales today</span><b>₹18,450</b></div><div class="tile"><span>To collect</span><b>₹6,200</b></div><div class="tile"><span>Bills</span><b>42</b></div><div class="tile"><span>Low stock</span><b>3 items</b></div></div>
    <div class="row">INV-0142 · Ramesh <i>Paid</i></div>
    <div class="row">INV-0141 · Walk-in <i>Paid</i></div>
    <div class="row">INV-0140 · Sunita <i class="u">Udhaar</i></div>
    <div class="sale">+ New sale</div>
  </div></div>
</div></header>

<section id="features"><div class="wrap">
  <h2>Everything your counter needs</h2>
  <p class="sub">One app for billing, money owed, stock, customers and selling online. Simple enough for the first day, complete enough for a busy shop.</p>
  <div class="grid">${FEATURES.map((f) => `<div class="feat">${icon(f.icon)}<h3>${esc(f.title)}</h3><p>${esc(f.text)}</p></div>`).join('')}</div>
</div></section>

<section class="alt" id="shops"><div class="wrap">
  <h2>Built for every kind of shop</h2>
  <p class="sub">Start with a ready product list for your trade, or try it first with a sample shop.</p>
  <div class="shops">${SHOPS.map((s) => `<span>${esc(s)}</span>`).join('')}</div>
</div></section>

<section><div class="wrap">
  <h2>Start in five minutes</h2>
  <p class="sub">No setup visit, no training needed.</p>
  <div class="steps">
    <div class="step"><h3>Log in with your number</h3><p>Enter the OTP we send by SMS. No password to remember.</p></div>
    <div class="step"><h3>Add your shop</h3><p>Name, GSTIN if you have one, and your items from the ready list.</p></div>
    <div class="step"><h3>Make your first bill</h3><p>Tap New sale, pick items, take cash or UPI, share on WhatsApp.</p></div>
  </div>
</div></section>

<section class="alt" id="pricing"><div class="wrap">
  <h2>Simple prices</h2>
  <p class="sub">Try everything free for ${input.trialDays} days. Then stay on Free, or pick a plan. Prices are plus 18% GST.</p>
  ${months.length > 1 ? `<div class="toggle" role="group" aria-label="Plan length">${months.map((m) => `<button type="button" data-m="${m}" aria-pressed="${m === defaultMonths}">${m} months</button>`).join('')}</div>` : ''}
  <div class="plans">
    <article class="plan">
      <h3>Free</h3>
      <p class="price"><span class="amt">₹0</span></p>
      <p class="per">forever</p>
      <ul>${freeLines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      <a class="btn line" href="/app">Start free</a>
    </article>
    ${planCards}
  </div>
  <div class="trialbar"><b>Free trial:</b> every feature for ${input.trialDays} days, up to ${input.trial.bills} bills, ${input.trial.items} items and ${input.trial.customers} customers. Your data stays when it ends.</div>
</div></section>

<section id="faq"><div class="wrap">
  <h2>Questions</h2>
  <p class="sub">Anything else? Message us.</p>
  ${FAQ.map(([q, a], i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
</div></section>

<section id="contact" style="padding-top:0"><div class="wrap">
  <div class="contact">
    <div><h2>${waNumber ? 'Talk to us' : 'Ready to start?'}</h2><p>${waNumber ? 'Need help choosing a plan, moving from another app, or setting up your shop? We reply on WhatsApp.' : `Try every feature free for ${input.trialDays} days. You can upgrade from More → Plan in the app.`}</p></div>
    <div class="cta">
      ${waNumber ? `<a class="btn solid" href="${esc(waLink('Hi, I want to know more about ApnaGalla.'))}" target="_blank" rel="noopener">WhatsApp us</a><a class="btn line" href="tel:+${waNumber}">Call +${waNumber.replace(/^91/, '91 ')}</a>` : `<a class="btn solid" href="/app">Start free trial</a>`}
    </div>
  </div>
</div></section>

<footer><div class="wrap">
  <div class="by"><span>© ${year} ApnaGalla · A product of</span><a href="https://srijanlabs.in" target="_blank" rel="noopener">Srijan Labs</a></div>
  <nav><a href="/privacy">Privacy policy</a><a href="/download">Android app (APK)</a><a href="/app">Log in</a></nav>
</div></footer>
<script>
(function(){
  var bs=document.querySelectorAll('.toggle button');
  function fmt(p){return '\\u20b9'+Math.round(p/100).toLocaleString('en-IN')}
  bs.forEach(function(b){b.addEventListener('click',function(){
    var m=b.getAttribute('data-m');
    bs.forEach(function(x){x.setAttribute('aria-pressed',String(x===b))});
    document.querySelectorAll('.plan[data-p'+m+']').forEach(function(c){
      var p=+c.getAttribute('data-p'+m);
      c.querySelector('.amt').textContent=fmt(p);
      c.querySelector('.mo').textContent=m;
      c.querySelector('.pm').textContent=fmt(p/m);
    });
  })});
})();
</script>
</body></html>`;
}
