export interface ThumbWindow {
  start: number;
  end: number;
}

/** Half-width of the thumbnail loading window around the current page (± this many pages). */
export const THUMB_HALF_WINDOW = 12;

export const THUMB_ITEM_WIDTH = 66;
export const THUMB_GAP = 9;
export const THUMB_PITCH = THUMB_ITEM_WIDTH + THUMB_GAP;
/** Matches the scroller horizontal padding (`px-0.5` = 2px). */
export const THUMB_TRACK_PAD_X = 2;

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
 * `leadingPad` is the scroller's left padding in px used to align slot 0.
 * When `rtl` is true, slot 0 holds page `totalPages` and the rightmost slot holds page 1.
 */
export function thumbCenterPage(
  scrollLeft: number,
  viewportWidth: number,
  pitch: number,
  totalPages: number,
  leadingPad = 14,
  rtl = false
): number {
  if (totalPages <= 0 || pitch <= 0) return 1;
  const rawSlot = Math.round((scrollLeft + viewportWidth / 2 - leadingPad) / pitch);
  const clampedSlot = Math.min(Math.max(0, rawSlot), totalPages - 1);
  return rtl ? totalPages - clampedSlot : clampedSlot + 1;
}

/** Visual 0-based slot index for a 1-indexed page number. */
export function thumbSlotIndex(page: number, totalPages: number, rtl = false): number {
  if (totalPages <= 0) return 0;
  const clamped = Math.min(Math.max(1, page), totalPages);
  return rtl ? totalPages - clamped : clamped - 1;
}

/** Total width of the inner virtualized thumbnail track in px (excluding outer padding). */
export function thumbTrackWidth(totalPages: number): number {
  return totalPages > 0 ? totalPages * THUMB_PITCH - THUMB_GAP : 0;
}

/** Scroll offset that centers the given 1-indexed page within the strip viewport. */
export function thumbCenterScrollLeft(
  page: number,
  totalPages: number,
  viewportWidth: number,
  rtl = false,
  leadingPad = THUMB_TRACK_PAD_X
): number {
  if (totalPages <= 0) return 0;
  const slot = thumbSlotIndex(page, totalPages, rtl);
  const itemCenter = leadingPad + slot * THUMB_PITCH + THUMB_ITEM_WIDTH / 2;
  const totalContentWidth = thumbTrackWidth(totalPages) + leadingPad * 2;
  const maxScroll = Math.max(0, totalContentWidth - viewportWidth);
  return Math.min(Math.max(0, itemCenter - viewportWidth / 2), maxScroll);
}

/** True when the entire thumbnail tile for `page` lies within the visible viewport. */
export function isThumbPageVisible(
  page: number,
  totalPages: number,
  scrollLeft: number,
  viewportWidth: number,
  rtl = false,
  leadingPad = THUMB_TRACK_PAD_X
): boolean {
  if (totalPages <= 0 || viewportWidth <= 0) return false;
  const slot = thumbSlotIndex(page, totalPages, rtl);
  const itemLeft = leadingPad + slot * THUMB_PITCH;
  const itemRight = itemLeft + THUMB_ITEM_WIDTH;
  return itemLeft >= scrollLeft && itemRight <= scrollLeft + viewportWidth;
}
