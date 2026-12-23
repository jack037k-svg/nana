import { describe, expect, it } from 'vitest';
import {
  applyEdgeDragResistance,
  clampZoomOffset,
  clampZoomOffsetToStage,
  computePinchZoom,
  computeWheelZoomRatio,
  computeZoomAtPoint,
  easeOutCubic,
  normalizeWheelDelta,
  resolveHorizontalTapZone,
  resolveSlideRelease,
  resolveVerticalReaderTapAction,
  resolveVerticalTapZone,
  stepZoomInertia,
  WHEEL_LINE_PX,
  WHEEL_ZOOM_DELTA_CLAMP_PX,
  WHEEL_ZOOM_SENSITIVITY,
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

  it('normalizes wheel delta across pixel, line, and page modes', () => {
    expect(normalizeWheelDelta(100, 0, 800)).toBe(100);
    expect(normalizeWheelDelta(3, 1, 800)).toBe(3 * WHEEL_LINE_PX);
    expect(normalizeWheelDelta(-1, 2, 900)).toBe(-900);
  });

  it('computes clamped exponential wheel zoom ratios', () => {
    const zoomIn = computeWheelZoomRatio(-100, 0, 800);
    const zoomOut = computeWheelZoomRatio(100, 0, 800);
    expect(zoomIn).toBeCloseTo(Math.exp(100 * WHEEL_ZOOM_SENSITIVITY));
    expect(zoomOut).toBeCloseTo(Math.exp(-100 * WHEEL_ZOOM_SENSITIVITY));
    expect(zoomIn * zoomOut).toBeCloseTo(1);

    // Extreme deltas are clamped to WHEEL_ZOOM_DELTA_CLAMP_PX
    expect(computeWheelZoomRatio(-10000, 0, 800)).toBeCloseTo(
      Math.exp(WHEEL_ZOOM_DELTA_CLAMP_PX * WHEEL_ZOOM_SENSITIVITY)
    );
    expect(computeWheelZoomRatio(10000, 0, 800)).toBeCloseTo(
      Math.exp(-WHEEL_ZOOM_DELTA_CLAMP_PX * WHEEL_ZOOM_SENSITIVITY)
    );
  });

  it('clamps zoom offsets to actual stage content bounds on widescreen and scrolled views', () => {
    // Narrow portrait page (400x800) inside widescreen viewport (1200x800)
    const widescreenGeo = {
      viewport: { left: 0, top: 0, width: 1200, height: 800 },
      contentWidth: 400,
      contentHeight: 800,
      baseCenterX: 600,
      baseCenterY: 400,
    };
    // At 2x: scaledW = 800 <= 1200 so X stays centered (0); scaledH = 1600 > 800 so Y clamps to [-400, 400]
    expect(clampZoomOffsetToStage(2, 300, 900, widescreenGeo)).toEqual({ x: 0, y: 400 });
    expect(clampZoomOffsetToStage(2, -300, -900, widescreenGeo)).toEqual({ x: 0, y: -400 });

    // Scrolled tall page (800x1600) where stage center is above viewport center (baseCenterY = 200)
    const scrolledGeo = {
      viewport: { left: 0, top: 0, width: 800, height: 600 },
      contentWidth: 800,
      contentHeight: 1600,
      baseCenterX: 400,
      baseCenterY: 200,
    };
    // At 2x: scaledH = 3200, half = 1600
    // minY = 600 - 200 - 1600 = -1200, maxY = 0 - 200 + 1600 = 1400
    expect(clampZoomOffsetToStage(2, 0, -2000, scrolledGeo)).toEqual({ x: 0, y: -1200 });
    expect(clampZoomOffsetToStage(2, 0, 2000, scrolledGeo)).toEqual({ x: 0, y: 1400 });
  });

  it('computes focal-anchored zoom against stage geometry and clamps inertia', () => {
    const geo = {
      viewport: { left: 0, top: 0, width: 1000, height: 600 },
      contentWidth: 600,
      contentHeight: 600,
      baseCenterX: 500,
      baseCenterY: 300,
    };
    // Zooming at (700, 400) by 2x -> scaledW = 1200 (max pan X = 100), scaledH = 1200 (max pan Y = 300)
    // Raw cx = 200 -> nextX = 200 - 200*2 = -200 -> clamped to -100
    // Raw cy = 100 -> nextY = 100 - 100*2 = -100 -> stays -100
    const zoomed = computeZoomAtPoint({ scale: 1, x: 0, y: 0 }, { x: 700, y: 400 }, { x: 700, y: 400 }, 2, geo);
    expect(zoomed).toEqual({ scale: 2, x: -100, y: -100 });

    const inertia = stepZoomInertia({ scale: 2, x: 95, y: 0 }, 20, 0, 16, 1000, 600, geo);
    expect(inertia.x).toBe(100);
    expect(inertia.vx).toBeCloseTo(18.2);
  });
});
