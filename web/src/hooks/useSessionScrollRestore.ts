import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

const SCROLL_STORAGE_PREFIX = 'nana.scroll.v1';

function readSavedScrollY(key: string): number | null {
  try {
    const raw = sessionStorage.getItem(`${SCROLL_STORAGE_PREFIX}:${key}`);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

function saveScrollY(key: string, value: number) {
  try {
    const pathname = key.split('?')[0];
    // Drop superseded entries for the same pathname (replace-updated params
    // change the key while staying on the page).
    const stale: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const entryKey = sessionStorage.key(i);
      if (!entryKey?.startsWith(`${SCROLL_STORAGE_PREFIX}:`)) continue;
      const entryPath = entryKey.slice(SCROLL_STORAGE_PREFIX.length + 1).split('?')[0];
      if (entryPath === pathname && entryKey !== `${SCROLL_STORAGE_PREFIX}:${key}`) {
        stale.push(entryKey);
      }
    }
    for (const entryKey of stale) sessionStorage.removeItem(entryKey);
    sessionStorage.setItem(`${SCROLL_STORAGE_PREFIX}:${key}`, String(Math.round(value)));
  } catch {
    // Ignore storage errors (private mode, quota).
  }
}

/**
 * Restores the vertical scroll position saved for the current URL
 * (pathname + search) when returning to the page in the same tab, and saves
 * it again on unmount. Pass `ready` once the page content has its real
 * height so the restore is not clamped by a still-loading layout.
 */
export function useSessionScrollRestore(ready: boolean) {
  const { pathname, search } = useLocation();
  const initialKeyRef = useRef(`${pathname}${search}`);
  const latestKeyRef = useRef(initialKeyRef.current);
  latestKeyRef.current = `${pathname}${search}`;
  const [savedY] = useState(() => readSavedScrollY(initialKeyRef.current));
  const restoredRef = useRef(false);

  useEffect(() => {
    // Save continuously: by unmount time the next page may already have
    // clamped window.scrollY (e.g. the reader's fixed viewport), so the
    // last pre-navigation position would be lost.
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const key = latestKeyRef.current;
        // Skip saves after navigation away: the incoming page (e.g. the
        // reader's fixed viewport) clamps scrollY to 0, which would
        // overwrite the real pre-navigation position.
        if (window.location.pathname !== key.split('?')[0]) return;
        saveScrollY(key, window.scrollY);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
      // No final save here: the next page may already have clamped
      // window.scrollY, which would overwrite the last real position
      // saved by the scroll listener above.
    };
  }, []);

  useEffect(() => {
    if (!ready || restoredRef.current) return;
    restoredRef.current = true;
    const y = savedY;
    if (y === null || y === 0) return;
    // Content height may still be settling (async previews/virtualization)
    // when `ready` first flips; retry until the target position fits.
    const delays = [0, 150, 400, 900];
    const timers = delays.map((delay, index) =>
      window.setTimeout(() => {
        const maxY = document.documentElement.scrollHeight - window.innerHeight;
        if (maxY >= y || index === delays.length - 1) {
          window.scrollTo(0, y);
        }
      }, delay)
    );
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [ready, savedY]);
}
