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
export function getThumbWindow(
  center: number,
  totalPages: number,
  half: number = THUMB_HALF_WINDOW
): ThumbWindow {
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
