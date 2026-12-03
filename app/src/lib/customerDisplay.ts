/**
 * R15 B8: a customer-facing screen. The counter posts the cart on a BroadcastChannel; a second
 * window on the same computer (dragged to a second monitor or a small screen facing the customer)
 * shows it big. Also kept in localStorage so a display opened mid-bill catches up.
 */
export interface DisplayState {
  shop: string;
  lines: { name: string; qty: number; unit: string; amount: number }[];
  total: number;
  /** UPI link for the QR once the customer is paying, else null. */
  upi: string | null;
  at: number;
}

const KEY = 'apnagalla.display';
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(KEY) : null;

export function postDisplay(s: Omit<DisplayState, 'at'>): void {
  const full = { ...s, at: Date.now() };
  try {
    localStorage.setItem(KEY, JSON.stringify(full));
  } catch {
    /* storage full: the channel still carries it */
  }
  channel?.postMessage(full);
}

export function lastDisplay(): DisplayState | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as DisplayState | null;
  } catch {
    return null;
  }
}

export function onDisplay(cb: (s: DisplayState) => void): () => void {
  const fn = (e: MessageEvent<DisplayState>) => cb(e.data);
  channel?.addEventListener('message', fn);
  return () => channel?.removeEventListener('message', fn);
}
