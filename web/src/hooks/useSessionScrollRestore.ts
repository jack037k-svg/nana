import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

const SCROLL_STORAGE_KEY = 'nana.scroll.v2';
const MAX_SCROLL_ENTRIES = 40;
const SAVE_DEBOUNCE_MS = 120;

type ScrollMapEntries = Array<[string, number]>;

function readScrollMap(): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = sessionStorage.getItem(SCROLL_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const entry of parsed as ScrollMapEntries) {
      if (
        Array.isArray(entry) &&
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'number' &&
        Number.isFinite(entry[1]) &&
        entry[1] >= 0
      ) {
        map.set(entry[0], entry[1]);
      }
    }
  } catch {
    // Ignore storage errors (private mode, quota).
  }
  return map;
}

function writeScrollMap(map: Map<string, number>) {
  try {
    const entries = Array.from(map.entries());
    const trimmed = entries.length > MAX_SCROLL_ENTRIES ? entries.slice(-MAX_SCROLL_ENTRIES) : entries;
    sessionStorage.setItem(SCROLL_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors (private mode, quota).
  }
}

export function readSavedScrollY(key: string): number | null {
  const value = readScrollMap().get(key);
  return value !== undefined ? value : null;
}

export function saveScrollY(key: string, value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  const map = readScrollMap();
  // Delete & re-insert to move key to most-recently-used position.
  map.delete(key);
  map.set(key, Math.round(value));
  writeScrollMap(map);
}

/**
 * Restores the vertical scroll position saved for the current URL
 * (pathname + search) when returning to the page in the same tab, and saves
 * scroll updates into a bounded LRU session map. Pass `ready` once the page
 * content has its real height so the restore is not clamped by a still-loading
 * layout.
 */
export function useSessionScrollRestore(ready: boolean) {
  const { pathname, search } = useLocation();
  const key = `${pathname}${search}`;
  const latestKeyRef = useRef(key);
  const restoredForKeyRef = useRef<string | null>(null);

  useEffect(() => {
    latestKeyRef.current = key;
  }, [key]);

  useEffect(() => {
    // Save continuously (debounced): by unmount time the next page may already
    // have clamped window.scrollY (e.g. the reader's fixed viewport).
    let timerId: number | null = null;
    const onScroll = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      const snapshotKey = latestKeyRef.current;
      const snapshotY = window.scrollY;
      timerId = window.setTimeout(() => {
        timerId = null;
        // Skip saves after navigation away: the incoming page clamps scrollY to 0.
        if (`${window.location.pathname}${window.location.search}` !== snapshotKey) return;
        saveScrollY(snapshotKey, snapshotY);
      }, SAVE_DEBOUNCE_MS);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!ready || restoredForKeyRef.current === key) return;
    restoredForKeyRef.current = key;
    const y = readSavedScrollY(key);
    if (y === null || y === 0) return;

    let cancelled = false;
    const timers: number[] = [];

    const cancelPending = () => {
      if (cancelled) return;
      cancelled = true;
      for (const timer of timers) window.clearTimeout(timer);
      timers.length = 0;
      detachUserListeners();
    };

    const onUserScrollKey = (e: KeyboardEvent) => {
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'PageDown' ||
        e.key === 'PageUp' ||
        e.key === 'Home' ||
        e.key === 'End' ||
        e.key === ' '
      ) {
        cancelPending();
      }
    };

    const detachUserListeners = () => {
      window.removeEventListener('wheel', cancelPending);
      window.removeEventListener('touchstart', cancelPending);
      window.removeEventListener('pointerdown', cancelPending);
      window.removeEventListener('keydown', onUserScrollKey);
    };

    window.addEventListener('wheel', cancelPending, { passive: true });
    window.addEventListener('touchstart', cancelPending, { passive: true });
    window.addEventListener('pointerdown', cancelPending, { passive: true });
    window.addEventListener('keydown', onUserScrollKey);

    // Content height may still be settling (async previews/virtualization)
    // when `ready` first flips; retry until the target position fits.
    const delays = [0, 150, 400, 900];
    delays.forEach((delay, index) => {
      const id = window.setTimeout(() => {
        if (cancelled) return;
        const maxY = document.documentElement.scrollHeight - window.innerHeight;
        if (maxY >= y || index === delays.length - 1) {
          window.scrollTo(0, y);
          if (Math.abs(window.scrollY - y) <= 2 || index === delays.length - 1) {
            cancelPending();
          }
        }
      }, delay);
      timers.push(id);
    });

    return cancelPending;
  }, [ready, key]);
}
