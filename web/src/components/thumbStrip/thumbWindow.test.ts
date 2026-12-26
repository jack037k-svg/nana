import { describe, expect, it } from 'vitest';
import {
  THUMB_GAP,
  THUMB_ITEM_WIDTH,
  THUMB_PITCH,
  THUMB_TRACK_PAD_X,
  isThumbPageVisible,
  thumbCenterPage,
  thumbCenterScrollLeft,
  thumbSlotIndex,
  thumbTrackWidth,
} from './thumbWindow';

describe('thumbWindow fixed-pitch geometry', () => {
  it('computes slot indices for LTR and RTL with clamping', () => {
    expect(thumbSlotIndex(1, 2000, false)).toBe(0);
    expect(thumbSlotIndex(1000, 2000, false)).toBe(999);
    expect(thumbSlotIndex(2000, 2000, false)).toBe(1999);
    expect(thumbSlotIndex(0, 2000, false)).toBe(0);
    expect(thumbSlotIndex(9999, 2000, false)).toBe(1999);

    expect(thumbSlotIndex(1, 2000, true)).toBe(1999);
    expect(thumbSlotIndex(1000, 2000, true)).toBe(1000);
    expect(thumbSlotIndex(2000, 2000, true)).toBe(0);
    expect(thumbSlotIndex(0, 2000, true)).toBe(1999);
    expect(thumbSlotIndex(9999, 2000, true)).toBe(0);

    expect(thumbSlotIndex(1, 0, false)).toBe(0);
    expect(thumbSlotIndex(1, 0, true)).toBe(0);
  });

  it('computes exact inner track width excluding outer padding', () => {
    expect(thumbTrackWidth(0)).toBe(0);
    expect(thumbTrackWidth(-5)).toBe(0);
    expect(thumbTrackWidth(1)).toBe(THUMB_ITEM_WIDTH);
    expect(thumbTrackWidth(2)).toBe(THUMB_ITEM_WIDTH * 2 + THUMB_GAP);
    expect(thumbTrackWidth(2000)).toBe(2000 * THUMB_PITCH - THUMB_GAP);
  });

  it('clamps centered scrollLeft at edges and when viewport exceeds track width', () => {
    expect(thumbCenterScrollLeft(1, 0, 500, false)).toBe(0);
    expect(thumbCenterScrollLeft(1, 2000, 500, false)).toBe(0);
    expect(thumbCenterScrollLeft(2000, 2000, 500, true)).toBe(0);

    const maxScroll = thumbTrackWidth(2000) + THUMB_TRACK_PAD_X * 2 - 500;
    expect(thumbCenterScrollLeft(2000, 2000, 500, false)).toBe(maxScroll);
    expect(thumbCenterScrollLeft(1, 2000, 500, true)).toBe(maxScroll);

    // Viewport wider than total content width
    expect(thumbCenterScrollLeft(2, 3, 800, false)).toBe(0);
    expect(thumbCenterScrollLeft(2, 3, 800, true)).toBe(0);
  });

  it('round-trips interior pages between thumbCenterScrollLeft and thumbCenterPage', () => {
    const total = 2000;
    const viewport = 500;
    for (const rtl of [false, true]) {
      for (const page of [25, 500, 1000, 1500, 1975]) {
        const scrollLeft = thumbCenterScrollLeft(page, total, viewport, rtl, THUMB_TRACK_PAD_X);
        expect(
          thumbCenterPage(scrollLeft, viewport, THUMB_PITCH, total, THUMB_TRACK_PAD_X, rtl)
        ).toBe(page);
      }
    }
  });

  it('checks full tile visibility within the viewport for LTR and RTL', () => {
    const total = 2000;
    const viewport = 500;
    const scrollLeftLtr = thumbCenterScrollLeft(1000, total, viewport, false, THUMB_TRACK_PAD_X);
    expect(isThumbPageVisible(1000, total, scrollLeftLtr, viewport, false, THUMB_TRACK_PAD_X)).toBe(true);
    expect(isThumbPageVisible(1, total, scrollLeftLtr, viewport, false, THUMB_TRACK_PAD_X)).toBe(false);
    expect(isThumbPageVisible(2000, total, scrollLeftLtr, viewport, false, THUMB_TRACK_PAD_X)).toBe(false);

    const scrollLeftRtl = thumbCenterScrollLeft(1000, total, viewport, true, THUMB_TRACK_PAD_X);
    expect(isThumbPageVisible(1000, total, scrollLeftRtl, viewport, true, THUMB_TRACK_PAD_X)).toBe(true);
    expect(isThumbPageVisible(1, total, scrollLeftRtl, viewport, true, THUMB_TRACK_PAD_X)).toBe(false);
    expect(isThumbPageVisible(2000, total, scrollLeftRtl, viewport, true, THUMB_TRACK_PAD_X)).toBe(false);

    expect(isThumbPageVisible(1, 0, 0, viewport, false)).toBe(false);
    expect(isThumbPageVisible(1, 10, 0, 0, false)).toBe(false);
  });
});
