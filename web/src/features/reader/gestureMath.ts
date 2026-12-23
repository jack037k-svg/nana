import type { VerticalTapDirection } from '@/stores/settings';

export const DRAG_THRESHOLD_PX = 8;
export const COMMIT_VELOCITY_PX_PER_MS = 0.4;
export const SLIDE_ANIM_MS = 115;
export const INERTIA_FRICTION = 0.91;
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
export const ZOOM_ACTIVE_EPSILON = 1.02;
export const WHEEL_LINE_PX = 33;
export const WHEEL_ZOOM_SENSITIVITY = 0.0022;
export const WHEEL_ZOOM_DELTA_CLAMP_PX = 240;

export interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ZoomStageGeometry {
  viewport: ViewportRect;
  contentWidth: number;
  contentHeight: number;
  baseCenterX: number;
  baseCenterY: number;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export function normalizeWheelDelta(delta: number, deltaMode: number, viewportExtent = 800): number {
  if (deltaMode === 1) return delta * WHEEL_LINE_PX;
  if (deltaMode === 2) return delta * Math.max(1, viewportExtent);
  return delta;
}

export function computeWheelZoomRatio(deltaY: number, deltaMode: number, viewportHeight = 800): number {
  const normalized = normalizeWheelDelta(deltaY, deltaMode, viewportHeight);
  const clamped = clamp(normalized, -WHEEL_ZOOM_DELTA_CLAMP_PX, WHEEL_ZOOM_DELTA_CLAMP_PX);
  return Math.exp(-clamped * WHEEL_ZOOM_SENSITIVITY);
}

export function clampZoomOffset(
  scale: number,
  x: number,
  y: number,
  viewportWidth: number,
  viewportHeight: number
): Point2D {
  if (scale <= 1.01) return { x: 0, y: 0 };
  const maxX = (viewportWidth * (scale - 1)) / 2;
  const maxY = (viewportHeight * (scale - 1)) / 2;
  return {
    x: clamp(x, -maxX, maxX),
    y: clamp(y, -maxY, maxY),
  };
}

export function clampZoomOffsetToStage(
  scale: number,
  x: number,
  y: number,
  geo: ZoomStageGeometry
): Point2D {
  if (scale <= 1.01) return { x: 0, y: 0 };
  const scaledW = geo.contentWidth * scale;
  const scaledH = geo.contentHeight * scale;

  const clampedX =
    scaledW <= geo.viewport.width
      ? geo.viewport.left + geo.viewport.width / 2 - geo.baseCenterX
      : clamp(
          x,
          geo.viewport.left + geo.viewport.width - geo.baseCenterX - scaledW / 2,
          geo.viewport.left - geo.baseCenterX + scaledW / 2
        );

  const clampedY =
    scaledH <= geo.viewport.height
      ? geo.viewport.top + geo.viewport.height / 2 - geo.baseCenterY
      : clamp(
          y,
          geo.viewport.top + geo.viewport.height - geo.baseCenterY - scaledH / 2,
          geo.viewport.top - geo.baseCenterY + scaledH / 2
        );

  return { x: clampedX, y: clampedY };
}

/**
 * Computes the next focal-point-anchored zoom state against stage content geometry.
 */
export function computeZoomAtPoint(
  prev: ZoomState,
  prevFocal: Point2D,
  nextFocal: Point2D,
  scaleRatio: number,
  geo: ZoomStageGeometry | null
): ZoomState {
  const nextScale = clamp(prev.scale * scaleRatio, ZOOM_MIN, ZOOM_MAX);
  const ratio = nextScale / prev.scale;

  let nextX = prev.x + (nextFocal.x - prevFocal.x);
  let nextY = prev.y + (nextFocal.y - prevFocal.y);

  if (geo) {
    const cx = nextFocal.x - geo.baseCenterX;
    const cy = nextFocal.y - geo.baseCenterY;
    nextX = cx - (cx - nextX) * ratio;
    nextY = cy - (cy - nextY) * ratio;
  }

  if (nextScale <= ZOOM_ACTIVE_EPSILON) {
    return { scale: 1, x: 0, y: 0 };
  }

  const clamped = geo ? clampZoomOffsetToStage(nextScale, nextX, nextY, geo) : { x: nextX, y: nextY };
  return { scale: nextScale, x: clamped.x, y: clamped.y };
}

/**
 * Computes the next focal-point-anchored pinch zoom state.
 */
export function computePinchZoom(
  prev: ZoomState,
  prevMid: Point2D,
  nextMid: Point2D,
  distRatio: number,
  rect: ViewportRect | null
): ZoomState {
  const geo: ZoomStageGeometry | null = rect
    ? {
        viewport: rect,
        contentWidth: rect.width,
        contentHeight: rect.height,
        baseCenterX: rect.left + rect.width / 2,
        baseCenterY: rect.top + rect.height / 2,
      }
    : null;
  return computeZoomAtPoint(prev, prevMid, nextMid, distRatio, geo);
}

/**
 * Advances one zoom pan inertia step and reports when velocity decays to rest.
 */
export function stepZoomInertia(
  zoom: ZoomState,
  vx: number,
  vy: number,
  dtMs: number,
  viewportWidth: number,
  viewportHeight: number,
  stageGeo?: ZoomStageGeometry | null
): { x: number; y: number; vx: number; vy: number; done: boolean } {
  if (Math.abs(vx) < 0.4 && Math.abs(vy) < 0.4) {
    return { x: zoom.x, y: zoom.y, vx: 0, vy: 0, done: true };
  }
  const decay = INERTIA_FRICTION ** (Math.max(1, dtMs) / 16);
  let nextVx = vx * decay;
  let nextVy = vy * decay;
  const clamped = stageGeo
    ? clampZoomOffsetToStage(zoom.scale, zoom.x + nextVx, zoom.y + nextVy, stageGeo)
    : clampZoomOffset(zoom.scale, zoom.x + nextVx, zoom.y + nextVy, viewportWidth, viewportHeight);
  if (clamped.x === zoom.x) nextVx = 0;
  if (clamped.y === zoom.y) nextVy = 0;
  return {
    x: clamped.x,
    y: clamped.y,
    vx: nextVx,
    vy: nextVy,
    done: Math.abs(nextVx) < 0.4 && Math.abs(nextVy) < 0.4,
  };
}

/**
 * Applies subtle rubber-band resistance when dragging past the first or last spread.
 */
export function applyEdgeDragResistance(
  rawOffset: number,
  leftHasTarget: boolean,
  rightHasTarget: boolean
): number {
  const movingRight = rawOffset > 0;
  const hasTarget = movingRight ? leftHasTarget : rightHasTarget;
  return hasTarget ? rawOffset : rawOffset * 0.25;
}

export type SlideReleaseResult =
  | { action: 'commit'; turnDir: 'next' | 'prev'; targetX: number }
  | { action: 'boundary'; turnDir: 'next' | 'prev'; targetX: 0 }
  | { action: 'snapback'; targetX: 0 };

/**
 * Resolves a horizontal page-drag release into a page turn, boundary hit, or snap-back.
 */
export function resolveSlideRelease(
  totalDx: number,
  elapsedMs: number,
  viewportW: number,
  rtl: boolean,
  leftHasTarget: boolean,
  rightHasTarget: boolean
): SlideReleaseResult {
  const velocity = totalDx / Math.max(1, elapsedMs);
  const shouldCommit = Math.abs(totalDx) > viewportW / 3 || Math.abs(velocity) > COMMIT_VELOCITY_PX_PER_MS;

  if (!shouldCommit || totalDx === 0) {
    return { action: 'snapback', targetX: 0 };
  }

  const movingRight = totalDx > 0;
  const turnDir: 'next' | 'prev' = movingRight ? (rtl ? 'next' : 'prev') : rtl ? 'prev' : 'next';
  const hasTarget = movingRight ? leftHasTarget : rightHasTarget;

  if (hasTarget) {
    return { action: 'commit', turnDir, targetX: movingRight ? viewportW : -viewportW };
  }
  return { action: 'boundary', turnDir, targetX: 0 };
}

/**
 * Maps a horizontal normalized tap X position [0, 1] to page navigation or HUD toggle.
 */
export function resolveHorizontalTapZone(
  relX: number,
  rtl: boolean,
  tapTurnEnabled: boolean,
  isZoomed: boolean
): 'next' | 'prev' | 'hud' {
  if (!tapTurnEnabled || isZoomed) return 'hud';
  if (relX < 0.3) return rtl ? 'next' : 'prev';
  if (relX > 0.7) return rtl ? 'prev' : 'next';
  return 'hud';
}

/**
 * Maps a vertical normalized tap Y position [0, 1] to scroll-up, scroll-down, or HUD toggle.
 */
export function resolveVerticalTapZone(relY: number, tapTurnEnabled: boolean): 'up' | 'down' | 'hud' {
  if (!tapTurnEnabled) return 'hud';
  if (relY < 0.22) return 'up';
  if (relY > 0.78) return 'down';
  return 'hud';
}

/**
 * Resolves a tap in vertical scroll mode using either horizontal (left=prev, right=next)
 * or vertical (top=prev, bottom=next) zones.
 */
export function resolveVerticalReaderTapAction(
  relX: number,
  relY: number,
  tapTurnEnabled: boolean,
  direction: VerticalTapDirection
): 'prev' | 'next' | 'hud' {
  if (direction === 'horizontal') {
    return resolveHorizontalTapZone(relX, false, tapTurnEnabled, false);
  }
  const zone = resolveVerticalTapZone(relY, tapTurnEnabled);
  if (zone === 'up') return 'prev';
  if (zone === 'down') return 'next';
  return 'hud';
}
