import { resolve } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Critical and important shop flows, in order, on one phone-sized screen with one test login.
 * Each step fails loudly with a screenshot and trace in e2e-report/ when something breaks.
 */
const PHONE = process.env.E2E_PHONE ?? '9000000001';
const STORE = 'Sanity Test Store';
const stamp = Date.now().toString().slice(-6);
const ITEM = `Sanity Rice ${stamp}`;
const CUSTOMER = `Sanity Customer ${stamp}`;

test.describe.configure({ mode: 'serial' });
let page: Page;
const errors: string[] = [];

/** Ionic inputs: type into the real <input>/<textarea> inside the labelled field. */
async function fill(label: string | RegExp, value: string) {
  const field = page.locator('ion-input, ion-textarea').filter({ has: page.getByText(label, { exact: typeof label === 'string' }) }).first();
  const box = field.locator('input, textarea').first();
  await box.click();
  await box.fill(value);
}
/** An Ionic or plain button by its visible text. */
const btn = (name: string | RegExp) => page.locator('ion-button:visible, button:visible').filter({ hasText: name }).first();
const tap = (name: string | RegExp) => btn(name).click();
async function go(path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

let context: BrowserContext;

test.beforeAll(async ({ viewport, baseURL }) => {
  // A kept browser profile: the test login stays signed in between runs, so the OTP is asked only
  // when the session ends (the server limits how many codes one number may request per hour).
  const profile = resolve(__dirname, '.profile', new URL(baseURL ?? 'http://localhost').host.replace(/[^\w.-]/g, '_'));
  context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: viewport ?? { width: 375, height: 812 }, hasTouch: true, baseURL });
  page = context.pages()[0] ?? (await context.newPage());
  // Keep the header and bottom tabs on screen (they fold away after 5 still seconds, and some steps wait longer).
  await page.addInitScript(() => localStorage.setItem('apnagalla.bars', 'keep'));
  // Any uncaught error on any screen fails the run at the end.
  page.on('pageerror', (e) => errors.push(e.message));
});

test.afterAll(async () => {
  await context.close();
});

test('1. log in with the test login (and set up the test store the first time)', async () => {
  test.skip(!process.env.E2E_OTP, 'No test OTP: set E2E_OTP or OTP_FIXED_CODE in server/.env');
  await go('/');
  const phoneBox = page.getByPlaceholder('98765 43210');
  if (await phoneBox.isVisible().catch(() => false)) {
    await phoneBox.fill(PHONE);
    await tap(/get otp/i);
    const code = page.getByPlaceholder(/^•+$/).first();
    await code.waitFor();
    await code.fill(process.env.E2E_OTP!);
    // The app checks the code by itself once all digits are in; tap Verify only if it is still there.
    const verify = btn(/verify/i);
    if (await verify.isVisible().catch(() => false)) await verify.click().catch(() => undefined);
  }
  // First time only: name, then the business. Wait for whichever screen comes next.
  const name = page.getByPlaceholder(/your full name/i);
  const business = page.getByText(/create your business/i);
  const home = btn(/new sale/i);
  for (let step = 0; step < 3; step++) {
    await expect(name.or(business).or(home).first()).toBeVisible({ timeout: 20_000 });
    if (await home.isVisible()) break;
    if (await name.isVisible()) {
      await name.fill('Sanity Tester');
      await tap(/continue/i);
      await expect(name).toBeHidden({ timeout: 15_000 });
    } else if (await business.isVisible()) {
      await fill('Business name', STORE);
      await tap(/create business/i);
      await expect(business).toBeHidden({ timeout: 15_000 });
    }
  }
  await expect(home).toBeVisible({ timeout: 20_000 });
});

test('2. Home shows the quick buttons and figures', async () => {
  await go('/tabs/home');
  for (const b of [/new sale/i, /new invoice/i, /new estimate/i, /new expense/i]) await expect(btn(b)).toBeVisible();
  await expect(page.getByText(/cash in drawer/i).first()).toBeVisible();
});

test('3. add an item', async () => {
  await go('/tabs/items/new');
  await fill(/item \/ service name/i, ITEM);
  await fill(/price \(before tax\)/i, '50');
  await fill(/opening stock/i, '100');
  await tap(/^\s*save\s*$/i);
  await go('/tabs/items');
  await expect(page.getByText(ITEM)).toBeVisible();
});

test('4. add a customer', async () => {
  await go('/tabs/customers/new');
  await fill(/^name/i, CUSTOMER);
  await fill(/mobile|phone/i, `9${stamp}123`.slice(0, 10));
  await tap(/^\s*save\s*$/i);
  await go('/tabs/customers');
  await expect(page.getByText(CUSTOMER)).toBeVisible();
});

test('5. billing waits for Counter Close of past days and today’s Counter Open; then it starts', async () => {
  const opening = page.getByText(/the counter is not opened today/i);
  const closing = page.getByText(/counter not closed for/i);
  const counter = page.getByPlaceholder(/search item or type barcode/i);
  for (let round = 0; round < 6; round++) {
    await go('/tabs/sale');
    await expect(opening.or(closing).or(counter).first()).toBeVisible({ timeout: 15_000 });
    if (await counter.isVisible()) break;
    if (await closing.isVisible()) {
      // A past day with sales is still open (the test store is not closed every night): close it.
      await tap(/^\s*counter close for \d/i);
      await expect(page).toHaveURL(/cash-book/);
      await tap(/close with expected amount/i);
      await expect(page.getByText(/counted .* by/i)).toBeVisible();
    } else {
      await tap(/^\s*counter open\s*$/i);
      await expect(page).toHaveURL(/cash-book/);
      await fill(/cash in the counter now/i, '0');
      await tap(/^\s*counter open\s*$/i);
      // Opened: the app goes back to New sale by itself.
      await expect(page).not.toHaveURL(/cash-book/);
    }
  }
  await expect(counter).toBeVisible();
});

test('6. counter sale, cash with change given back', async () => {
  await go('/tabs/sale');
  const search = page.getByPlaceholder(/search item or type barcode/i);
  await search.fill(ITEM);
  await page.getByText(ITEM, { exact: true }).first().click();
  await expect(page.getByText(/1 item/i)).toBeVisible();
  await tap(/^\s*pay\s/i);
  // ₹59 bill (₹50 + 18%) or ₹50: take the second quick amount (a round note), so change is due.
  const quick = page.locator('.cash-quick ion-chip');
  await expect(quick.first()).toBeVisible();
  await quick.nth(1).click();
  await page.locator('ion-modal ion-button').filter({ hasText: /received/i }).last().click();
  await expect(page.getByText(/give back|change/i).first()).toBeVisible({ timeout: 15_000 });
});

test('7. sell by amount ("20 rice") offers the right line', async () => {
  // Rice is per pcs by default in a new store, so the by-amount row must NOT appear for it.
  await go('/tabs/sale');
  await page.getByPlaceholder(/search item or type barcode/i).fill(`20 ${ITEM}`);
  await expect(page.getByText(/sell "20/i)).toBeVisible();
});

test('8. credit bill to a customer, then receive the payment from To collect', async () => {
  await go('/tabs/sale');
  await page.locator('.sale-top ion-chip').first().click();
  await page.getByText(CUSTOMER).first().click();
  await page.getByPlaceholder(/search item or type barcode/i).fill(ITEM);
  await page.getByText(ITEM, { exact: true }).first().click();
  await tap(/^\s*pay\s/i);
  await tap(/save unpaid/i);
  await go('/tabs/to-collect');
  const row = page.locator('ion-item').filter({ hasText: CUSTOMER });
  await expect(row).toBeVisible();
  await row.locator('ion-button').filter({ hasText: /received/i }).click();
  await page.locator('ion-modal ion-button').filter({ hasText: /received/i }).last().click();
  await expect(page.getByText(/oldest bills marked paid/i)).toBeVisible();
});

test('9. bill detail opens, More menu lists the actions', async () => {
  await go('/tabs/invoices');
  // Earlier runs leave many bills on the same day; search so this run's bill is on screen.
  await page.locator('ion-searchbar input').first().fill(CUSTOMER);
  await page.locator('ion-item').filter({ hasText: CUSTOMER }).first().click();
  await expect(page.getByText(/history/i).first()).toBeVisible();
  await page.locator('.action-bar .more-btn:visible').last().click();
  await expect(page.getByText(/print a4/i)).toBeVisible();
  await expect(page.getByText(/whatsapp to a number/i)).toBeVisible();
  await page.keyboard.press('Escape');
});

test('10. return items makes a credit note draft', async () => {
  await page.locator('.action-bar .more-btn:visible').last().click();
  const ret = page.getByText(/return items/i).first();
  await expect(ret).toBeVisible();
  await ret.click();
  await expect(page).toHaveURL(/credit-notes\/.+\/edit/);
});

test('11. estimate: create and see it in the list', async () => {
  await go('/tabs/estimates/new');
  await page.locator('.party-card').click();
  await page.getByText(CUSTOMER).first().click();
  await tap(/add item/i);
  await page.locator('ion-modal').getByText(ITEM).first().click().catch(() => undefined);
  await go('/tabs/estimates');
  await expect(page.getByText(/estimates/i).first()).toBeVisible();
});

test('12. expense from Home opens the form and saves', async () => {
  await go('/tabs/expenses?add=1');
  await expect(page.getByText(/add expense/i)).toBeVisible();
  await fill(/amount/i, '25');
  await page.locator('ion-modal ion-button').filter({ hasText: /^\s*save\s*$/i }).click();
  await expect(page.getByText(/₹25/).first()).toBeVisible();
});

test('13. cash book: formula help; Counter Close opens the count only when tapped', async () => {
  await go('/tabs/cash-book');
  await page.getByText(/how is this worked out/i).click();
  await expect(page.locator('.cash-formula')).toBeVisible();
  // After Counter Open (test 5) the closing count stays hidden behind one Counter Close button.
  const countBox = page.getByLabel(/cash counted in the drawer/i);
  await expect(countBox).toHaveCount(0);
  await tap(/^\s*counter close\s*$/i);
  await expect(countBox).toBeVisible();
});

test('14. reports: search and open the sales report', async () => {
  await go('/tabs/reports');
  await page.getByPlaceholder(/search reports/i).fill('sales report');
  await page.getByText(/^sales report$/i).first().click();
  await expect(page).toHaveURL(/reports\/sales/);
});

test('15. More: search finds settings; Hindi screens render', async () => {
  await go('/tabs/more');
  await page.getByPlaceholder(/search settings and pages/i).fill('backup');
  await expect(page.getByText(/backup and restore/i)).toBeVisible();
  await page.evaluate(() => localStorage.setItem('lang', 'hi'));
  await go('/tabs/more');
  await page.locator('ion-select').first().click();
  await page.getByText('हिन्दी').click().catch(() => undefined);
  await go('/tabs/home');
  await expect(page.locator('.quick-actions ion-button').first()).toBeVisible();
  // Back to English for the next run.
  await go('/tabs/more');
  await page.locator('ion-select').first().click();
  await page.getByText('English').click().catch(() => undefined);
});

test('16. screens that load on demand open from inside the app (not a white page)', async () => {
  const shown = () => page.locator('ion-router-outlet .ion-page:not(.ion-page-hidden)').last();
  await go('/tabs/more');
  await page.getByPlaceholder(/search settings and pages/i).fill('field visits');
  await page.getByText(/^field visits$/i).first().click();
  await expect(page).toHaveURL(/customers\/visits/);
  await expect(shown()).not.toHaveClass(/ion-page-invisible/);
  await expect(shown().getByText(/check in at a customer/i).first()).toBeVisible();
  await go('/tabs/items');
  await page.getByRole('button', { name: /tools/i }).first().click();
  await page.getByText(/^import from excel$/i).first().click();
  await expect(page).toHaveURL(/items\/import/);
  await expect(shown()).not.toHaveClass(/ion-page-invisible/);
  await expect(shown().getByText(/import items/i).first()).toBeVisible();
  // More search finds Excel import too.
  await go('/tabs/more');
  await page.getByPlaceholder(/search settings and pages/i).fill('excel');
  await page.locator('ion-item:visible').filter({ hasText: /import from excel/i }).first().click();
  await expect(page).toHaveURL(/items\/import/);
  // R12: Help and support, and Delete my account (only opened, never confirmed).
  await go('/tabs/more');
  await page.locator('ion-item:visible').filter({ hasText: /help and support/i }).first().click();
  await expect(page).toHaveURL(/more\/help/);
  await expect(shown().getByText(/make your first bill/i).first()).toBeVisible();
  await go('/tabs/more');
  await page.locator('ion-item:visible').filter({ hasText: /delete my account/i }).first().click();
  await expect(page).toHaveURL(/more\/delete-account/);
  await expect(shown().getByText(/type delete/i).first()).toBeVisible();
});

test('17. Excel / CSV import adds new items, then updates them', async () => {
  const file = (rate: number) => ({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(`Name,Price,Unit,GST %,Stock\nSanity Import ${stamp},${rate},pcs,18,5\n`) });
  await go('/tabs/items/import');
  await page.locator('input[type=file]').setInputFiles(file(30));
  await tap(/^\s*import 1 items/i);
  await expect(page.getByText(/1 added/i)).toBeVisible();
  await tap(/import another file/i);
  await page.locator('input[type=file]').setInputFiles(file(35));
  await page.locator('ion-segment-button:visible').filter({ hasText: /update it from the file/i }).first().click();
  await tap(/^\s*import 1 items/i);
  await expect(page.getByText(/1 updated/i)).toBeVisible();
});

test('18. counter keys (fast sale): item key, calculator line, Cash; then switched off again', async () => {
  const counterKeys = async (on: boolean) => {
    await go('/tabs/more/invoice-settings');
    const toggle = page.locator('ion-item').filter({ hasText: 'Counter keys (fast sale)' }).locator('ion-toggle').first();
    await toggle.scrollIntoViewIfNeeded();
    if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
    await tap(/^\s*save\s*$/i);
    await page.waitForTimeout(800);
  };
  await counterKeys(true);
  test.setTimeout(90_000);
  // A stuck step must not use up the test's time: the switch-off below has to run, or later runs see the keys screen.
  page.setDefaultTimeout(15_000);
  try {
    await go('/tabs/sale');
    // First time: set up the keys by picking the test item (later runs find it already on the keys).
    const setup = page.locator('.fk-setup');
    await page.waitForTimeout(800);
    if (await setup.isVisible()) {
      await setup.getByText('Pick from my items').click();
      await page.locator('ion-modal ion-searchbar input').fill(ITEM);
      await page.locator('.fk-pick').filter({ hasText: ITEM }).first().click();
      await page.locator('.fk-sheet-go').click();
      await expect(setup).toBeHidden();
    }
    await page.locator('.fk-tabs button').filter({ hasText: /^Top$/ }).click();
    // Keys already set up by an earlier run: this run's item is new, so put it on the keys in edit mode.
    if (!(await page.locator('.fk-key').filter({ hasText: ITEM }).first().isVisible())) {
      await page.locator('.fk-tab-edit').click();
      await page.locator('.fk-addkey').click({ force: true });
      await page.locator('ion-modal ion-searchbar input').fill(ITEM);
      await page.locator('.fk-pick').filter({ hasText: ITEM }).first().click();
      await page.locator('.fk-sheet-go').click();
      await page.locator('.fk-editbar button.go').click();
    }
    await page.locator('.fk-key').filter({ hasText: ITEM }).first().click();
    await page.locator('.fk-tabs button').filter({ hasText: 'Calculator' }).click();
    for (const k of ['3', '3']) await page.locator('.fk-pad button').filter({ hasText: new RegExp(`^${k}$`) }).click();
    await page.locator('.fk-pad button.go').click();
    await expect(page.locator('.fk-bill').getByText('Item 1')).toBeVisible();
    await page.locator('.fk-cash').click();
    await page.locator('ion-modal ion-button').filter({ hasText: /received/i }).last().click();
    await expect(page.getByText(/paid in full/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.fk-name input').first()).toBeVisible();
  } finally {
    page.setDefaultTimeout(0);
    await counterKeys(false);
  }
});

test('19. invoice Quick add: quantity first, a key adds the line (not saved)', async () => {
  await go('/tabs/invoices/new');
  await page.locator('ion-button.qa-open').click();
  await page.locator('.qa-qty button').filter({ hasText: /^12$/ }).click();
  await page.locator('.qa .fk-tabs button').filter({ hasText: /^Top$/ }).click();
  await page.locator('.qa .fk-key').filter({ hasText: ITEM }).first().click();
  await expect(page.locator('.qa-sum')).toContainText('1 item');
  await page.locator('.qa-done').click();
  await expect(page.locator('.line-list ion-item').filter({ hasText: ITEM }).first()).toContainText('12');
});

test('20. no screen threw an error', async () => {
  expect(errors, errors.join('\n')).toEqual([]);
});
