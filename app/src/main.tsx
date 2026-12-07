import { setupIonicReact } from '@ionic/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { requestPersistentStorage } from './lib/db';
import { loadAppLanguage } from './lib/i18n';
import { installCrashReports } from './lib/crashReport';
import { applyTheme, chooseFirstTheme, watchPhoneDarkMode } from './lib/theme';

/* Ionic core + utility CSS */
import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/padding.css';
import '@ionic/react/css/flex-utils.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/display.css';
import '@ionic/react/css/palettes/dark.class.css';
import './theme.css';
import './fresh.css';
import './counterKeys.css';

setupIonicReact({ mode: 'md' });
// The look (Classic, Fresh Light, Fresh Dark) goes on before the first screen is drawn, so nothing flashes.
applyTheme();
watchPhoneDarkMode();
void chooseFirstTheme(async () => (await import('./lib/db')).db.profiles.count().then((n) => n > 0));
void import('./lib/display').then((m) => m.loadDisplay());

// R13: the web app keeps working on a computer with no internet (built app only, not in the phone app).
if (import.meta.env.PROD && 'serviceWorker' in navigator && !(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
installCrashReports();
void requestPersistentStorage();

// The language must be known before anything is drawn.
void loadAppLanguage().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
