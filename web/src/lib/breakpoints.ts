import { useCallback, useSyncExternalStore } from 'react';

export const BREAKPOINT_SM = 640;
export const BREAKPOINT_MD = 768;
export const BREAKPOINT_LG = 1024;

export function resolveGridColumns(
  width: number,
  mobileCols: 2 | 3,
  desktopCols: 4 | 5 | 6 | 7
): number {
  if (width >= BREAKPOINT_LG) return desktopCols;
  if (width >= BREAKPOINT_SM) return Math.min(desktopCols, Math.max(mobileCols + 1, 4));
  return mobileCols;
}

export function useMediaQuery(query: string, fallback = false): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onStoreChange);
      return () => mql.removeEventListener('change', onStoreChange);
    },
    [query]
  );

  const getSnapshot = useCallback(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return fallback;
    return window.matchMedia(query).matches;
  }, [query, fallback]);

  return useSyncExternalStore(subscribe, getSnapshot, () => fallback);
}

export function useIsSmDesktop(): boolean {
  return useMediaQuery(`(min-width: ${BREAKPOINT_SM}px)`, true);
}

export function useIsMdDesktop(): boolean {
  return useMediaQuery(`(min-width: ${BREAKPOINT_MD}px)`, true);
}

export function useIsDesktop(): boolean {
  return useMediaQuery(`(min-width: ${BREAKPOINT_LG}px)`, true);
}
