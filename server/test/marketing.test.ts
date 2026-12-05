import { describe, expect, it } from 'vitest';
import { SEED } from '../src/billing/billing';
import { homePage } from '../src/marketing/home';

/** The marketing page at / : features, languages, and AI credits only while they are switched on. */
describe('marketing page', () => {
  const base = { plans: SEED, trialDays: 14, trial: { bills: 100, items: 50, customers: 25 } };

  it('shows the current features, all 9 languages and extra stores on Dukan Pro', () => {
    const html = homePage(base);
    for (const s of ['AI that saves typing', 'Your shop every morning', 'Wishes, coupons and loyalty', 'Phone and computer']) expect(html).toContain(s);
    expect(html).toContain('Hindi, Gujarati, Punjabi, Marathi, Bangla, Tamil, Telugu, Kannada and English');
    expect(html).toContain('Covers 3 of your shops, more at a special price');
    for (const q of ['How do I get the Android app?', 'Can my customers pay me by UPI?', 'Can I print barcode labels for my items?']) expect(html).toContain(q);
    expect(html).not.toContain('AI credits');
    expect(html).toContain('<a class="btn line" href="/download">Download Android app</a>');
  });

  it('lists each plan’s monthly AI credits when AI credits are on', () => {
    const html = homePage({ ...base, ai: { monthly: { pro: 50, dukan: 10 }, welcome: 5 } });
    expect(html).toContain('5 AI credits to try');
    expect(html).toContain('10 AI credits every month');
    expect(html).toContain('50 AI credits every month');
  });
});
