import type { PayHow, PayStart } from '@invoice/shared';
import { api } from './api';
import { CLIENT_KIND } from './platform';

/**
 * Razorpay Standard Checkout: the payment popup on our own page.
 *   1. the server makes a Razorpay order (it hands back keyId + orderId),
 *   2. checkout.js opens the popup for that order,
 *   3. on success the three signed values go back to the server, which checks the signature
 *      and marks the plan or credits paid (the order.paid webhook is the backup).
 * The phone app keeps payment links (opened in the browser, where UPI apps open reliably), and the
 * website falls back to a link when checkout.js can't load (blocked or offline).
 */
const SRC = 'https://checkout.razorpay.com/v1/checkout.js';

interface RazorpayResult {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}
interface RazorpayInstance {
  open(): void;
  on(event: 'payment.failed', fn: (r: { error?: { description?: string } }) => void): void;
}
type RazorpayCtor = new (options: Record<string, unknown>) => RazorpayInstance;

let loading: Promise<RazorpayCtor | null> | null = null;

/** Loads checkout.js once; null when it can't (offline, blocked by an ad blocker). */
export function loadCheckout(timeoutMs = 10_000): Promise<RazorpayCtor | null> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  loading ??= new Promise<RazorpayCtor | null>((resolve) => {
    const s = document.createElement('script');
    const done = (ok: boolean) => {
      clearTimeout(timer);
      if (!ok) {
        s.remove();
        loading = null; // try again next time
      }
      resolve(ok ? (w.Razorpay ?? null) : null);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    s.src = SRC;
    s.async = true;
    s.onload = () => done(true);
    s.onerror = () => done(false);
    document.head.appendChild(s);
  });
  return loading;
}

/** Opens the popup for one order. Resolves with the signed result, or null when the payer closes it. */
export function openCheckout(
  Razorpay: RazorpayCtor,
  o: Extract<PayStart, { checkout: unknown }>['checkout'],
  prefill: { name?: string | null; contact?: string | null },
  onFailed?: (message: string) => void,
): Promise<{ orderId: string; paymentId: string; signature: string } | null> {
  return new Promise((resolve) => {
    const rzp = new Razorpay({
      key: o.keyId,
      amount: o.amount,
      currency: o.currency,
      name: 'ApnaGalla',
      description: o.description,
      order_id: o.orderId,
      prefill: { name: prefill.name ?? undefined, contact: prefill.contact ?? undefined },
      theme: { color: '#1f7a4d' },
      handler: (r: RazorpayResult) => resolve({ orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => resolve(null), confirm_close: true },
    });
    // A failed try keeps the popup open so the payer can try again; we only pass the reason on.
    rzp.on('payment.failed', (r) => onFailed?.(r.error?.description ?? ''));
    rzp.open();
  });
}

export type PayOutcome = 'paid' | 'closed' | 'link';

/**
 * Starts a payment the best way for this device. start(how) asks the server for a link or an order.
 * 'paid': the server confirmed it. 'closed': the payer closed the popup. 'link': a link was opened in
 * a new tab (the webhook marks it paid later).
 */
export async function payOnline(
  businessId: string,
  start: (how: PayHow) => Promise<PayStart>,
  prefill: { name?: string | null; contact?: string | null },
  onFailed?: (message: string) => void,
): Promise<PayOutcome> {
  const Razorpay = CLIENT_KIND === 'web' ? await loadCheckout() : null;
  const s = await start(Razorpay ? 'checkout' : 'link');
  if ('url' in s) {
    window.open(s.url, '_blank');
    return 'link';
  }
  const r = await openCheckout(Razorpay!, s.checkout, prefill, onFailed);
  if (!r) return 'closed';
  await api.billingVerify(businessId, r);
  return 'paid';
}
