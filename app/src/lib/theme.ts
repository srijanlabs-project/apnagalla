/**
 * The app's look, chosen per phone: Classic (the original), Fresh Light or Fresh Dark.
 * Kept in this phone's (or browser's) storage, not synced: the owner's phone and the counter phone may differ.
 * Classic follows the phone's dark mode; the Fresh looks are always light or always dark.
 * New installs start on Fresh Light; phones already using the app stay on Classic until changed.
 * High contrast (Display settings) always shows Classic, the plainest and most readable look.
 */
export type Theme = 'classic' | 'fresh-light' | 'fresh-dark';

export const THEMES: Theme[] = ['classic', 'fresh-light', 'fresh-dark'];
const KEY = 'apnagalla.theme';
const phoneDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;

/** The saved look, or null on a phone that has never chosen one. */
function savedTheme(): Theme | null {
  const v = localStorage.getItem(KEY);
  return v === 'classic' || v === 'fresh-light' || v === 'fresh-dark' ? v : null;
}

export function currentTheme(): Theme {
  return savedTheme() ?? 'classic';
}

/** Browser bar colour on the web app (phone browsers colour their top bar with it). */
const BAR: Record<'classic-light' | 'classic-dark' | Theme, string> = {
  'classic-light': '#ffffff',
  'classic-dark': '#181d1a',
  classic: '#ffffff',
  'fresh-light': '#eaf1e6',
  'fresh-dark': '#0b130e',
};

/** Puts the look on the page: a class for the Fresh styles, and Ionic's dark palette when the look is dark. */
export function applyTheme(theme: Theme = currentTheme()): void {
  const root = document.documentElement;
  const shown: Theme = root.classList.contains('high-contrast') ? 'classic' : theme;
  root.classList.remove('theme-fresh-light', 'theme-fresh-dark');
  if (shown !== 'classic') root.classList.add(`theme-${shown}`);
  const dark = shown === 'fresh-dark' || (shown === 'classic' && phoneDark());
  root.classList.toggle('ion-palette-dark', dark);
  // Phones with under 4 GB memory skip the live blur on the bottom bar, so scrolling stays smooth.
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  root.classList.toggle('low-end', memory != null && memory < 4);
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  meta.content = BAR[shown === 'classic' ? (dark ? 'classic-dark' : 'classic-light') : shown];
}

export function setTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme);
  applyTheme(theme);
}

/**
 * First start with no look chosen yet: a brand-new install gets Fresh Light; a phone that already
 * has a store on it (the app was in use before the looks existed) keeps Classic.
 */
export async function chooseFirstTheme(hasData: () => Promise<boolean>): Promise<void> {
  if (savedTheme()) return;
  setTheme((await hasData().catch(() => true)) ? 'classic' : 'fresh-light');
}

/** Classic follows the phone when it switches between light and dark. */
export function watchPhoneDarkMode(): void {
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
}
