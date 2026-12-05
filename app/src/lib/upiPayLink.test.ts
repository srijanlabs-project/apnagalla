import { describe, expect, it } from 'vitest';
import type { UpiId } from './db';
import { upiPayLink } from './khata';

/** Reminder messages carry an https link (clickable in WhatsApp and SMS), not upi://. */
describe('upiPayLink', () => {
  const upi = { upiId: 'ruby@oksbi', payeeName: "Ruby's Kitchen" } as UpiId;

  it('points at the server pay page for the exact amount', () => {
    const url = upiPayLink(upi, 225000, "Ruby's Kitchen", 'https://apnagalla.srijanlabs.in/');
    expect(url).toBe("https://apnagalla.srijanlabs.in/upi?pa=ruby%40oksbi&pn=Ruby%27s+Kitchen&am=2250.00&tn=Ruby%27s+Kitchen");
  });

  it('falls back to a upi:// link when there is no web address', () => {
    expect(upiPayLink(upi, 5000, 'Shop', '')).toMatch(/^upi:\/\/pay\?pa=ruby%40oksbi&.*am=50\.00.*&cu=INR$/);
  });
});
