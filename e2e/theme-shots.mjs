// Main screens in each look (Classic, Fresh Light, Fresh Dark), at phone width, using the sanity test login.
//   node e2e/theme-shots.mjs <out-folder> [classic,fresh-light,fresh-dark] [home,sale,...]
// Leaves the test login on the look it had before.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const out = process.argv[2] ?? 'theme-shots';
const themes = (process.argv[3] ?? 'classic,fresh-light,fresh-dark').split(',');
const SCREENS = {
  home: '/tabs/home',
  sale: '/tabs/sale',
  invoices: '/tabs/invoices',
  'new-invoice': '/tabs/invoices/new',
  customers: '/tabs/customers',
  items: '/tabs/items',
  'new-item': '/tabs/items/new',
  'cash-book': '/tabs/cash-book',
  reports: '/tabs/reports',
  'sales-report': '/tabs/reports/sales',
  more: '/tabs/more',
  'to-collect': '/tabs/to-collect',
  expenses: '/tabs/expenses',
};
const only = process.argv[4]?.split(',');
const base = process.env.E2E_BASE ?? 'http://localhost:5173';
const profile = resolve('e2e/.profile', new URL(base).host.replace(/[^\w.-]/g, '_'));
mkdirSync(out, { recursive: true });

// Tall enough to show most of a screen in one picture (Ionic scrolls inside the page, not the window).
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 390, height: 1500 }, deviceScaleFactor: 2, hasTouch: true, baseURL: base, colorScheme: 'light' });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const go = async (path) => {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
};
await go('/tabs/home');
const before = await page.evaluate(() => localStorage.getItem('apnagalla.theme'));
for (const theme of themes) {
  await page.evaluate((th) => localStorage.setItem('apnagalla.theme', th), theme);
  for (const [name, path] of Object.entries(SCREENS)) {
    if (only && !only.includes(name)) continue;
    await go(path);
    if (name === 'sale') {
      const chip = page.locator('.sale-quick ion-button').first();
      if (await chip.isVisible().catch(() => false)) await chip.click();
      await page.waitForTimeout(500);
    }
    await page.screenshot({ path: join(out, `${theme}-${name}.png`) });
  }
}
await page.evaluate((b) => (b ? localStorage.setItem('apnagalla.theme', b) : localStorage.removeItem('apnagalla.theme')), before);
await ctx.close();
console.log('done', out);
