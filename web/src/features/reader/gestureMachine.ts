import type { FitMode } from '@/stores/settings';
import {
  COMMIT_VELOCITY_PX_PER_MS,
  DRAG_THRESHOLD_PX,
  ZOOM_ACTIVE_EPSILON,
  type SlideReleaseResult,
} from './gestureMath';

export type GesturePhase = 'idle' | 'pending' | 'sliding' | 'panning' | 'pinching';

export interface ScrollBounds {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface PinchAnchor {
  dist: number;
  midX: number;
  midY: number;
}

export function computePinchAnchor(a: Point2D, b: Point2D): PinchAnchor {
  return {
    dist: Math.hypot(b.x - a.x, b.y - a.y),
    midX: (a.x + b.x) / 2,
    midY: (a.y + b.y) / 2,
  };
}

/**
 * Determines whether a drag that crossed DRAG_THRESHOLD_PX should transition
 * from `pending` into `sliding` (horizontal page turn), `panning` (zoomed pan),
 * or remain `idle` so native scroll handles it (`width` / `height` fitModes).
 */
export function resolveDragTransition(
  fitMode: FitMode,
  zoomScale: number,
  dx: number,
  dy: number,
  scrollBounds: ScrollBounds | null
): 'pending' | 'sliding' | 'panning' | 'native' {
  if (Math.abs(dx) <= DRAG_THRESHOLD_PX && Math.abs(dy) <= DRAG_THRESHOLD_PX) {
    return 'pending';
  }
  if (zoomScale > ZOOM_ACTIVE_EPSILON) {
    return 'panning';
  }
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (absDx < absDy) {
    return fitMode === 'width' ? 'native' : 'pending';
  }
  if (fitMode === 'height' && scrollBounds) {
    const maxScrollLeft = scrollBounds.scrollWidth - scrollBounds.clientWidth;
    if (maxScrollLeft > 1) {
      const canScrollRight = scrollBounds.scrollLeft < maxScrollLeft - 1;
      const canScrollLeft = scrollBounds.scrollLeft > 1;
      // Dragging finger left (dx < 0) scrolls content right; dragging right (dx > 0) scrolls left.
      if ((dx < 0 && canScrollRight) || (dx > 0 && canScrollLeft)) {
        return 'native';
      }
    }
  }
  return 'sliding';
}

/**
 * Computes slide release outcome using instantaneous release velocity `vxPxPerMs`
 * (signed px/ms: negative = swipe left, positive = swipe right) and guards
 * against zero-width viewports.
 */
export function resolveSlideReleaseByVelocity(
  totalDx: number,
  vxPxPerMs: number,
  viewportW: number,
  rtl: boolean,
  leftHasTarget: boolean,
  rightHasTarget: boolean
): SlideReleaseResult {
  const safeWidth = viewportW > 0 ? viewportW : 1;
  const distRatio = Math.abs(totalDx) / safeWidth;
  const speed = Math.abs(vxPxPerMs);
  const isFlick = speed >= COMMIT_VELOCITY_PX_PER_MS && Math.abs(totalDx) > 12;
  const shouldTurn = distRatio > 1 / 3 || isFlick;

  if (!shouldTurn || (totalDx === 0 && !isFlick)) {
    return { action: 'snapback', targetX: 0 };
  }

  const movingRight = isFlick ? vxPxPerMs > 0 : totalDx > 0;
  const turnDir: 'next' | 'prev' = movingRight ? (rtl ? 'next' : 'prev') : rtl ? 'prev' : 'next';
  const hasTarget = movingRight ? leftHasTarget : rightHasTarget;

  if (hasTarget) {
    return {
      action: 'commit',
      targetX: movingRight ? safeWidth : -safeWidth,
      turnDir,
    };
  }
  return { action: 'boundary', turnDir, targetX: 0 };
}
