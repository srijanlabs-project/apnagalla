import { IonIcon } from '@ionic/react';
import { chevronDown } from 'ionicons/icons';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { t } from '../lib/i18n';

/** How long a screen stays still before its header and the bottom tabs fold away. */
const IDLE_MS = 5000;
/** How far the page must scroll (up or down) before the bars come back; small moves and taps don't count. */
const SCROLL_PX = 30;
/** A scroll counts only this soon after the finger or wheel moved (momentum included), not one the layout caused. */
const GESTURE_MS = 1200;

/**
 * Phones: on every screen the header slides up and the bottom tabs slide down after 5 seconds, so the page gets the
 * whole height. Only a real scroll of the page, up or down, brings both back (not a tap, a small move or a sideways
 * swipe on keys or tabs, so the bars don't dance while billing); on a page too short to scroll, the ⌄ button at the
 * top does. A tap or a key restarts the 5 seconds, and opening another screen shows them. Not on a computer (`off`),
 * and not on New sale with counter keys, which has its own folded bar. Save / Pay bars at the bottom of forms stay.
 */
export default function AutoHideBars({ off }: { off: boolean }) {
  const { pathname } = useLocation();
  // The screen whose bars are folded away; another screen shows them again.
  const [hiddenOn, setHiddenOn] = useState<string | null>(null);
  // The tap-through tests keep the bars (they wait on screens longer than 5 seconds): localStorage apnagalla.bars = keep.
  const keep = off || localStorage.getItem('apnagalla.bars') === 'keep';
  const hidden = !keep && hiddenOn === pathname;

  useEffect(() => {
    if (keep) return;
    let timer = 0;
    let gestureAt = 0;
    let moved = 0;
    const lastTop = new WeakMap<HTMLElement, number>();
    const scrollers = new Set<HTMLElement>();
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.querySelector('.fk-page:not(.ion-page-hidden)')) setHiddenOn(pathname);
      }, IDLE_MS);
    };
    const show = () => {
      setHiddenOn(null);
      arm();
    };
    const onScroll = (e: Event) => {
      const el = e.currentTarget as HTMLElement;
      const top = el.scrollTop;
      const delta = Math.abs(top - (lastTop.get(el) ?? top));
      lastTop.set(el, top);
      if (Date.now() - gestureAt > GESTURE_MS) return; // the header folding moved the page, not the user
      moved += delta;
      if (moved >= SCROLL_PX) {
        moved = 0;
        show();
      }
    };
    // Ionic scrolls inside ion-content's shadow root, where scroll events don't reach the window: listen on the
    // scroller of the content the finger (or wheel) is on.
    const track = (e: Event) => {
      gestureAt = Date.now();
      const content = (e.target as Element | null)?.closest?.('ion-content') as HTMLIonContentElement | null;
      content?.getScrollElement?.().then((el) => {
        if (scrollers.has(el)) return;
        scrollers.add(el);
        lastTop.set(el, el.scrollTop);
        el.addEventListener('scroll', onScroll, { passive: true });
      });
    };
    const start = (e: Event) => {
      moved = 0;
      track(e);
      arm();
    };
    arm();
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', track, { passive: true });
    window.addEventListener('wheel', track, { passive: true });
    window.addEventListener('pointerdown', arm, { passive: true });
    window.addEventListener('keydown', arm);
    window.addEventListener('ag-show-bars', show);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', track);
      window.removeEventListener('wheel', track);
      window.removeEventListener('pointerdown', arm);
      window.removeEventListener('keydown', arm);
      window.removeEventListener('ag-show-bars', show);
      scrollers.forEach((el) => el.removeEventListener('scroll', onScroll));
      setHiddenOn(null); // another screen (or coming back to this one) starts with the bars showing
    };
  }, [keep, pathname]);

  useEffect(() => {
    document.body.classList.toggle('bars-off', hidden);
    return () => document.body.classList.remove('bars-off');
  }, [hidden]);

  if (!hidden) return null;
  return (
    <button type="button" className="bars-handle" aria-label={t('More')} onClick={() => window.dispatchEvent(new Event('ag-show-bars'))}>
      <IonIcon icon={chevronDown} />
    </button>
  );
}
