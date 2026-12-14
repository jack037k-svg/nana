import { describe, expect, it } from 'vitest';
import {
  applyEdgeDragResistance,
  clampZoomOffset,
  computePinchZoom,
  easeOutCubic,
  resolveHorizontalTapZone,
  resolveSlideRelease,
  resolveVerticalReaderTapAction,
  resolveVerticalTapZone,
  stepZoomInertia,
} from './gestureMath';

describe('gestureMath', () => {
  it('eases monotonically from 0 to 1', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875);
    expect(easeOutCubic(1)).toBe(1);
  });

  it('clamps zoom pan offset to viewport bounds and resets at 1x', () => {
    expect(clampZoomOffset(1, 50, -30, 400, 800)).toEqual({ x: 0, y: 0 });
    expect(clampZoomOffset(2, 500, -500, 400, 800)).toEqual({ x: 200, y: -400 });
    expect(clampZoomOffset(2, -120, 100, 400, 800)).toEqual({ x: -120, y: 100 });
  });

  it('computes focal-point-anchored pinch zoom and snaps near 1x', () => {
    const rect = { left: 0, top: 0, width: 400, height: 800 };
    const zoomed = computePinchZoom({ scale: 1, x: 0, y: 0 }, { x: 200, y: 400 }, { x: 200, y: 400 }, 2, rect);
    expect(zoomed).toEqual({ scale: 2, x: 0, y: 0 });

    // Off-center pinch shifts offset to keep focal point anchored
    const offCenter = computePinchZoom({ scale: 1, x: 0, y: 0 }, { x: 300, y: 400 }, { x: 300, y: 400 }, 2, rect);
    expect(offCenter.scale).toBe(2);
    expect(offCenter.x).toBe(-100);

    // Zooming back below epsilon resets cleanly to 1x
    const reset = computePinchZoom({ scale: 1.5, x: 40, y: -20 }, { x: 200, y: 400 }, { x: 200, y: 400 }, 0.5, rect);
    expect(reset).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('decays inertia velocity and zeroes velocity on clamped edge collision', () => {
    const step1 = stepZoomInertia({ scale: 2, x: 195, y: 0 }, 20, 0, 16, 400, 800);
    expect(step1.x).toBe(200);
    expect(step1.vx).toBeCloseTo(18.2);
    expect(step1.done).toBe(false);

    const step2 = stepZoomInertia({ scale: 2, x: step1.x, y: step1.y }, step1.vx, step1.vy, 16, 400, 800);
    expect(step2.x).toBe(200);
    expect(step2.vx).toBe(0);
    expect(step2.done).toBe(true);

    const rest = stepZoomInertia({ scale: 2, x: 0, y: 0 }, 0.2, -0.1, 16, 400, 800);
    expect(rest.done).toBe(true);
  });

  it('applies 0.25x drag resistance only when moving toward a missing neighbor', () => {
    expect(applyEdgeDragResistance(100, true, false)).toBe(100);
    expect(applyEdgeDragResistance(100, false, true)).toBe(25);
    expect(applyEdgeDragResistance(-100, true, false)).toBe(-25);
    expect(applyEdgeDragResistance(-100, false, true)).toBe(-100);
  });

  it('resolves slide release for LTR/RTL commit, boundary, and snapback', () => {
    // LTR dragging left (>1/3 viewport) moves next
    expect(resolveSlideRelease(-200, 500, 400, false, true, true)).toEqual({
      action: 'commit',
      turnDir: 'next',
      targetX: -400,
    });
    // RTL dragging right (fast flick) moves next
    expect(resolveSlideRelease(60, 100, 400, true, true, true)).toEqual({
      action: 'commit',
      turnDir: 'next',
      targetX: 400,
    });
    // Boundary hit when neighbor absent
    expect(resolveSlideRelease(-200, 300, 400, false, true, false)).toEqual({
      action: 'boundary',
      turnDir: 'next',
      targetX: 0,
    });
    // Small slow drag snaps back
    expect(resolveSlideRelease(30, 500, 400, false, true, true)).toEqual({
      action: 'snapback',
      targetX: 0,
    });
  });

  it('maps horizontal and vertical tap zones accurately', () => {
    expect(resolveHorizontalTapZone(0.1, true, true, false)).toBe('next');
    expect(resolveHorizontalTapZone(0.9, true, true, false)).toBe('prev');
    expect(resolveHorizontalTapZone(0.1, false, true, false)).toBe('prev');
    expect(resolveHorizontalTapZone(0.9, false, true, false)).toBe('next');
    expect(resolveHorizontalTapZone(0.5, false, true, false)).toBe('hud');
    expect(resolveHorizontalTapZone(0.1, true, false, false)).toBe('hud');
    expect(resolveHorizontalTapZone(0.1, true, true, true)).toBe('hud');

    expect(resolveVerticalTapZone(0.1, true)).toBe('up');
    expect(resolveVerticalTapZone(0.9, true)).toBe('down');
    expect(resolveVerticalTapZone(0.5, true)).toBe('hud');
    expect(resolveVerticalTapZone(0.1, false)).toBe('hud');

    // Vertical reader tap action supports both horizontal (left=prev, right=next) and vertical (top=prev, bottom=next)
    expect(resolveVerticalReaderTapAction(0.1, 0.5, true, 'horizontal')).toBe('prev');
    expect(resolveVerticalReaderTapAction(0.9, 0.5, true, 'horizontal')).toBe('next');
    expect(resolveVerticalReaderTapAction(0.5, 0.1, true, 'horizontal')).toBe('hud');
    expect(resolveVerticalReaderTapAction(0.1, 0.5, false, 'horizontal')).toBe('hud');

    expect(resolveVerticalReaderTapAction(0.5, 0.1, true, 'vertical')).toBe('prev');
    expect(resolveVerticalReaderTapAction(0.5, 0.9, true, 'vertical')).toBe('next');
    expect(resolveVerticalReaderTapAction(0.1, 0.5, true, 'vertical')).toBe('hud');
    expect(resolveVerticalReaderTapAction(0.5, 0.9, false, 'vertical')).toBe('hud');
  });
});
