import { kv } from './storage';
import { applyTheme } from './theme';

/** R14 accessibility, per device: bigger text and high contrast. */
export interface DisplaySettings {
  textScale: 1 | 1.15 | 1.3;
  highContrast: boolean;
}

const KEY = 'app.display';
export const DEFAULT_DISPLAY: DisplaySettings = { textScale: 1, highContrast: false };

export function applyDisplay(s: DisplaySettings): void {
  const root = document.documentElement;
  root.style.fontSize = s.textScale === 1 ? '' : `${Math.round(16 * s.textScale)}px`;
  root.classList.toggle('large-text', s.textScale > 1);
  root.classList.toggle('high-contrast', s.highContrast);
  applyTheme(); // high contrast always shows the plain Classic look
}

export async function loadDisplay(): Promise<DisplaySettings> {
  const s = { ...DEFAULT_DISPLAY, ...((await kv.get<Partial<DisplaySettings>>(KEY)) ?? {}) };
  applyDisplay(s);
  return s;
}

export async function saveDisplay(s: DisplaySettings): Promise<void> {
  await kv.set(KEY, s);
  applyDisplay(s);
}
