import { describe, expect, it } from 'vitest';
import { upiPage } from '../src/services/links';

/** /upi : the clickable https page that reminder messages link to; its button opens the UPI app. */
describe('UPI pay page', () => {
  it('shows the amount, a UPI button and a QR for the exact amount', async () => {
    const html = (await upiPage({ pa: 'ruby@oksbi', pn: "Ruby's Kitchen", am: '2250.00', tn: "Ruby's Kitchen" }))!;
    expect(html).toContain('<svg');
    expect(html).toContain('Or scan this QR');
    expect(html).toContain('Pay ₹2,250 by UPI');
    expect(html).toContain('href="upi://pay?pa=ruby%40oksbi&amp;pn=Ruby&#39;s%20Kitchen&amp;am=2250.00&amp;cu=INR');
    expect(html).toContain('Ruby&#39;s Kitchen</h1>');
  });

  it('refuses a missing or odd UPI ID or amount, and escapes text', async () => {
    expect(await upiPage({ am: '10' })).toBeNull();
    expect(await upiPage({ pa: 'not-an-id', am: '10' })).toBeNull();
    expect(await upiPage({ pa: 'a@b', am: '0' })).toBeNull();
    expect(await upiPage({ pa: 'ab@okaxis', am: 'abc' })).toBeNull();
    expect(await upiPage({ pa: 'ab@okaxis', am: '5', pn: '<script>' })).toContain('&lt;script&gt;');
  });
});
