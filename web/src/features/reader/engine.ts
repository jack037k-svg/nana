import type { FitMode, ReadingMode } from '@/stores/settings';

export interface PageDimensions {
  width: number;
  height: number;
}

export interface SpreadOptions {
  mode: ReadingMode;
  spreadCoverOffset: boolean;
  autoSingleWidePage: boolean;
  dimensions: Record<number, PageDimensions>;
}

/**
 * Computes logical spreads (1-indexed page numbers) for the active reading mode.
 */
export function buildSpreads(totalPages: number, opts: SpreadOptions): number[][] {
  if (totalPages <= 0) return [];
  const isSpread = opts.mode === 'spread-rtl' || opts.mode === 'spread-ltr';
  if (!isSpread) {
    return Array.from({ length: totalPages }, (_, i) => [i + 1]);
  }

  const isWide = (page: number): boolean => {
    if (!opts.autoSingleWidePage) return false;
    const dim = opts.dimensions[page];
    return Boolean(dim && dim.width > dim.height * 1.05);
  };

  const spreads: number[][] = [];
  let p = 1;

  if (opts.spreadCoverOffset && totalPages >= 1) {
    spreads.push([1]);
    p = 2;
  }

  while (p <= totalPages) {
    if (isWide(p) || p === totalPages || isWide(p + 1)) {
      spreads.push([p]);
      p += 1;
    } else {
      spreads.push([p, p + 1]);
      p += 2;
    }
  }

  return spreads;
}

export function findSpreadIndexForPage(spreads: number[][], page: number): number {
  if (spreads.length === 0) return 0;
  const idx = spreads.findIndex((s) => s.includes(page));
  if (idx !== -1) return idx;
  if (page <= 1) return 0;
  return spreads.length - 1;
}

/**
 * Returns 1-indexed page numbers to preload around currentPage, ordered by priority (ahead first).
 */
export function getPreloadWindow(
  currentPage: number,
  totalPages: number,
  behind: number,
  ahead: number
): number[] {
  if (totalPages <= 0) return [];
  const result: number[] = [];
  const seen = new Set<number>();

  const push = (p: number) => {
    if (p >= 1 && p <= totalPages && !seen.has(p)) {
      seen.add(p);
      result.push(p);
    }
  };

  push(currentPage);
  for (let i = 1; i <= ahead; i++) push(currentPage + i);
  for (let i = 1; i <= behind; i++) push(currentPage - i);

  return result;
}

export interface ThumbWindow {
  start: number;
  end: number;
}

/** Half-width of the thumbnail loading window around the current page (± this many pages). */
export const THUMB_HALF_WINDOW = 12;

/**
 * Returns the bounded [start, end] thumbnail window loaded around `center` (1-indexed).
 * Pages outside the window render as placeholders so scroll width is preserved.
 */
export function getThumbWindow(center: number, totalPages: number, half: number = THUMB_HALF_WINDOW): ThumbWindow {
  if (totalPages <= 0) return { start: 1, end: 0 };
  const c = Math.min(Math.max(1, center), totalPages);
  return {
    start: Math.max(1, c - half),
    end: Math.min(totalPages, c + half),
  };
}

/** True when the strip's center page has reached the window edge and the window should slide. */
export function shouldShiftThumbWindow(centerPage: number, win: ThumbWindow, margin = 3): boolean {
  return centerPage <= win.start + margin || centerPage >= win.end - margin;
}

/**
 * Page nearest the strip viewport center for a given scroll position.
 * `leadingPad` is the scroller's left padding in px used to align page 1.
 */
export function thumbCenterPage(
  scrollLeft: number,
  viewportWidth: number,
  pitch: number,
  totalPages: number,
  leadingPad = 14
): number {
  if (totalPages <= 0 || pitch <= 0) return 1;
  const page = Math.round((scrollLeft + viewportWidth / 2 - leadingPad) / pitch) + 1;
  return Math.min(Math.max(1, page), totalPages);
}

export function isRTLMode(mode: ReadingMode): boolean {
  return mode === 'single-rtl' || mode === 'spread-rtl';
}

export function isSpreadMode(mode: ReadingMode): boolean {
  return mode === 'spread-rtl' || mode === 'spread-ltr';
}

export function isVerticalMode(mode: ReadingMode): boolean {
  return mode === 'vertical' || mode === 'vertical-gapless';
}

export function isVerticalGaplessMode(mode: ReadingMode): boolean {
  return mode === 'vertical-gapless';
}

export interface VerticalSpan {
  top: number;
  bottom: number;
}

export type VerticalStepAction =
  | { type: 'page'; page: number }
  | { type: 'scroll'; top: number }
  | { type: 'boundary'; edge: 'start' | 'end' };

/**
 * Computes the rendered height of a page in vertical scroll mode without letterbox padding.
 */
export function computeVerticalPageHeight(
  dim: PageDimensions | undefined,
  columnWidth: number,
  viewportHeight: number,
  fitMode: FitMode,
  fallbackHeight: number
): number {
  if (!dim || dim.width <= 0 || dim.height <= 0) {
    return Math.max(1, fallbackHeight);
  }
  if (fitMode === 'height' && viewportHeight > 0) {
    return Math.max(1, viewportHeight);
  }
  if (columnWidth <= 0) {
    return Math.max(1, fallbackHeight);
  }
  const widthFittedHeight = columnWidth * (dim.height / dim.width);
  if (fitMode === 'contain' && viewportHeight > 0) {
    return Math.max(1, Math.min(viewportHeight, widthFittedHeight));
  }
  return Math.max(1, widthFittedHeight);
}

/**
 * Computes exact aspect-preserving width/height for a page in vertical `contain` fit mode,
 * keeping both dimensions within the active column width and viewport height.
 */
export function computeVerticalContainBox(
  dim: PageDimensions | undefined,
  columnWidth: number,
  viewportHeight: number
): { width: number; height: number } | null {
  if (!dim || dim.width <= 0 || dim.height <= 0 || columnWidth <= 0) {
    return null;
  }
  const widthFittedHeight = columnWidth * (dim.height / dim.width);
  const height = Math.max(
    1,
    viewportHeight > 0 ? Math.min(viewportHeight, widthFittedHeight) : widthFittedHeight
  );
  const width = Math.max(1, Math.min(columnWidth, height * (dim.width / dim.height)));
  return { width, height };
}

/**
 * Virtual scroll distance threshold before auto-advancing an archive that fits entirely
 * inside a single viewport (`maxScroll <= 0`) during continuous vertical auto-scroll.
 */
export function computeShortArchiveAutoScrollThreshold(viewportHeight: number): number {
  return Math.max(240, Math.round(Math.max(0, viewportHeight) * 0.6));
}

/**
 * Computes top/bottom edge spacer height so first and last pages can sit vertically centered
 * at scrollTop=0 and scrollTop=maxScroll without dead overscroll space.
 */
export function computeVerticalEdgeSpacer(pageHeight: number, viewportHeight: number, minPad = 0): number {
  if (viewportHeight <= 0 || pageHeight <= 0) return Math.max(0, minPad);
  return Math.max(minPad, Math.floor((viewportHeight - pageHeight) / 2));
}

/**
 * Computes the target scrollTop that places a page vertically centered in the viewport
 * (or top-aligned when the page itself is taller than the viewport).
 */
export function computeCenteredScrollTop(
  elTop: number,
  elHeight: number,
  viewportHeight: number,
  maxScroll: number
): number {
  if (viewportHeight <= 0) return 0;
  const raw = elHeight <= viewportHeight ? elTop - (viewportHeight - elHeight) / 2 : elTop;
  return Math.min(Math.max(0, maxScroll), Math.max(0, raw));
}

/**
 * Binary-searches monotonically ordered pages to find the page spanning or nearest the viewport center line.
 */
export function findCenterPageIndex(
  pageCount: number,
  getSpan: (page: number) => VerticalSpan | null,
  viewportCenterY: number,
  scrollTop: number,
  maxScroll: number
): number {
  if (pageCount <= 0) return 1;
  if (scrollTop <= 2) return 1;
  if (maxScroll > 0 && scrollTop >= maxScroll - 2) return pageCount;

  let lo = 1;
  let hi = pageCount;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = getSpan(mid);
    if (!span) break;
    if (viewportCenterY < span.top) {
      hi = mid - 1;
    } else if (viewportCenterY > span.bottom) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }

  if (hi < 1) return 1;
  if (lo > pageCount) return pageCount;

  const above = getSpan(hi);
  const below = getSpan(lo);
  if (!above) return lo;
  if (!below) return hi;

  const distAbove = Math.abs(viewportCenterY - above.bottom);
  const distBelow = Math.abs(below.top - viewportCenterY);
  return distAbove <= distBelow ? hi : lo;
}

const TALL_PAGE_TOLERANCE_PX = 12;

/**
 * Resolves a vertical tap step into either an intra-page scroll (for pages taller than the viewport),
 * an adjacent centered page jump, or an archive start/end boundary signal.
 */
export function resolveVerticalStepAction(
  direction: 'prev' | 'next',
  currentPage: number,
  pageCount: number,
  currentSpan: VerticalSpan | null,
  scrollTop: number,
  viewportHeight: number,
  maxScroll: number
): VerticalStepAction {
  if (pageCount <= 0) {
    return { type: 'boundary', edge: direction === 'next' ? 'end' : 'start' };
  }

  if (currentSpan && viewportHeight > 0) {
    const pageHeight = currentSpan.bottom - currentSpan.top;
    if (pageHeight > viewportHeight + TALL_PAGE_TOLERANCE_PX) {
      if (direction === 'next') {
        const remaining = currentSpan.bottom - (scrollTop + viewportHeight);
        if (remaining > TALL_PAGE_TOLERANCE_PX) {
          const step = Math.min(remaining, viewportHeight * 0.82);
          return { type: 'scroll', top: Math.min(Math.max(0, maxScroll), scrollTop + step) };
        }
      } else {
        const remaining = scrollTop - currentSpan.top;
        if (remaining > TALL_PAGE_TOLERANCE_PX) {
          const step = Math.min(remaining, viewportHeight * 0.82);
          return { type: 'scroll', top: Math.max(0, scrollTop - step) };
        }
      }
    }
  }

  if (direction === 'next') {
    if (currentPage < pageCount) return { type: 'page', page: currentPage + 1 };
    return { type: 'boundary', edge: 'end' };
  }
  if (currentPage > 1) return { type: 'page', page: currentPage - 1 };
  return { type: 'boundary', edge: 'start' };
}
