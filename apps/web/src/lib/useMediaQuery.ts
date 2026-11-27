import { useSyncExternalStore } from 'react';

/** True while the media query matches; updates on resize / rotation. False where matchMedia is missing (tests). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => (typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches),
    () => false,
  );
}

/** Below this the sidebar becomes a drawer behind a top bar (phones and portrait tablets). Keep in sync with nw.css. */
export const DRAWER_QUERY = '(max-width: 819px)';

/** Phones: one-pane layouts (chat, meetings popup). Keep in sync with the 760px rules in nw.css. */
export const PHONE_QUERY = '(max-width: 760px)';
