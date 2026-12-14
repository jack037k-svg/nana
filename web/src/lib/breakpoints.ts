import { useEffect, useState } from 'react';

export const BREAKPOINT_SM = 640;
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
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return fallback;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(query);
    setMatches(mql.matches);
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [query]);

  return matches;
}

export function useIsDesktop(): boolean {
  return useMediaQuery(`(min-width: ${BREAKPOINT_LG}px)`, true);
}
