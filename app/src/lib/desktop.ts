import { useEffect, useState } from 'react';
import { CLIENT_KIND } from './platform';

/** The desktop layout: only the website, and only on a screen at least 1024 px wide. Phones and the app keep the phone layout. */
export const DESKTOP_QUERY = '(min-width: 1024px)';

export function isDesktop(): boolean {
  return CLIENT_KIND === 'web' && typeof window !== 'undefined' && !!window.matchMedia?.(DESKTOP_QUERY).matches;
}

export function useDesktop(): boolean {
  const [on, setOn] = useState(isDesktop);
  useEffect(() => {
    if (CLIENT_KIND !== 'web') return;
    const m = window.matchMedia?.(DESKTOP_QUERY);
    if (!m) return;
    const change = () => setOn(m.matches);
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, []);
  return on;
}
