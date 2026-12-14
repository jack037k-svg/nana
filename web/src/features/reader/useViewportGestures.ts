import type React from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { FitMode, ReadingMode } from '@/stores/settings';
import {
  applyEdgeDragResistance,
  clampZoomOffset,
  computePinchZoom,
  DRAG_THRESHOLD_PX,
  easeOutCubic,
  resolveHorizontalTapZone,
  resolveSlideRelease,
  SLIDE_ANIM_MS,
  stepZoomInertia,
  ZOOM_ACTIVE_EPSILON,
  type ZoomState,
} from './gestureMath';

interface UseViewportGesturesOptions {
  spreadKey: string;
  mode: ReadingMode;
  fitMode: FitMode;
  rtl: boolean;
  tapTurnEnabled: boolean;
  leftHasTarget: boolean;
  rightHasTarget: boolean;
  onNext: () => void;
  onPrev: () => void;
  onToggleHud: () => void;
  onInteractionChange?: (active: boolean) => void;
}

interface ViewportAnimator {
  dragXRef: React.RefObject<number>;
  zoomRef: React.RefObject<ZoomState>;
  isSliding: () => boolean;
  cancel: () => void;
  applyTrackOffset: (px: number) => void;
  applyZoomTransform: () => void;
  animateTrackTo: (targetX: number, onComplete?: () => void) => void;
  startZoomInertia: (vxPxPerMs: number, vyPxPerMs: number) => void;
}

function useViewportAnimator(
  containerRef: React.RefObject<HTMLDivElement | null>,
  trackRef: React.RefObject<HTMLDivElement | null>,
  centerStageRef: React.RefObject<HTMLDivElement | null>
): ViewportAnimator {
  const dragXRef = useRef(0);
  const zoomRef = useRef<ZoomState>({ scale: 1, x: 0, y: 0 });
  const slideRafRef = useRef(0);
  const inertiaRafRef = useRef(0);

  const cancel = () => {
    if (slideRafRef.current) {
      cancelAnimationFrame(slideRafRef.current);
      slideRafRef.current = 0;
    }
    if (inertiaRafRef.current) {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = 0;
    }
  };

  const applyTrackOffset = (px: number) => {
    dragXRef.current = px;
    const el = trackRef.current;
    if (el) el.style.transform = `translate3d(${px}px, 0, 0)`;
  };

  const applyZoomTransform = () => {
    const el = centerStageRef.current;
    if (!el) return;
    const { scale, x, y } = zoomRef.current;
    el.style.transform =
      scale <= 1.001 && x === 0 && y === 0 ? '' : `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  };

  const animateTrackTo = (targetX: number, onComplete?: () => void) => {
    cancel();
    const fromX = dragXRef.current;
    if (Math.abs(targetX - fromX) < 0.5) {
      applyTrackOffset(targetX);
      onComplete?.();
      return;
    }
    const startTs = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startTs) / SLIDE_ANIM_MS);
      applyTrackOffset(fromX + (targetX - fromX) * easeOutCubic(progress));
      if (progress < 1) {
        slideRafRef.current = requestAnimationFrame(step);
      } else {
        slideRafRef.current = 0;
        onComplete?.();
      }
    };
    slideRafRef.current = requestAnimationFrame(step);
  };

  const startZoomInertia = (vxPxPerMs: number, vyPxPerMs: number) => {
    cancel();
    if (Math.hypot(vxPxPerMs, vyPxPerMs) < 0.08) return;
    let vx = vxPxPerMs * 16;
    let vy = vyPxPerMs * 16;
    let lastTs = performance.now();

    const step = (now: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) {
        inertiaRafRef.current = 0;
        return;
      }
      const next = stepZoomInertia(zoomRef.current, vx, vy, now - lastTs, rect.width, rect.height);
      lastTs = now;
      vx = next.vx;
      vy = next.vy;
      zoomRef.current.x = next.x;
      zoomRef.current.y = next.y;
      applyZoomTransform();
      if (next.done) {
        inertiaRafRef.current = 0;
        return;
      }
      inertiaRafRef.current = requestAnimationFrame(step);
    };
    inertiaRafRef.current = requestAnimationFrame(step);
  };

  return {
    dragXRef,
    zoomRef,
    isSliding: () => slideRafRef.current !== 0,
    cancel,
    applyTrackOffset,
    applyZoomTransform,
    animateTrackTo,
    startZoomInertia,
  };
}

export function useViewportGestures({
  spreadKey,
  mode,
  fitMode,
  rtl,
  tapTurnEnabled,
  leftHasTarget,
  rightHasTarget,
  onNext,
  onPrev,
  onToggleHud,
  onInteractionChange,
}: UseViewportGesturesOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const centerStageRef = useRef<HTMLDivElement>(null);

  const animator = useViewportAnimator(containerRef, trackRef, centerStageRef);
  const { dragXRef, zoomRef } = animator;

  const latestRef = useRef({
    rtl,
    tapTurnEnabled,
    leftHasTarget,
    rightHasTarget,
    onNext,
    onPrev,
    onToggleHud,
    onInteractionChange,
  });
  latestRef.current = {
    rtl,
    tapTurnEnabled,
    leftHasTarget,
    rightHasTarget,
    onNext,
    onPrev,
    onToggleHud,
    onInteractionChange,
  };

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const interactingRef = useRef(false);

  const gestureRef = useRef({
    startX: 0,
    startY: 0,
    startTime: 0,
    startDragX: 0,
    startTx: 0,
    startTy: 0,
    lastX: 0,
    lastY: 0,
    lastMoveTime: 0,
    vx: 0,
    vy: 0,
    pinchPrevDist: 0,
    pinchPrevMidX: 0,
    pinchPrevMidY: 0,
    hasDragged: false,
    isHorizontalSlide: false,
    wasPinching: false,
  });

  const syncInteraction = () => {
    const g = gestureRef.current;
    const pointerInteracting =
      pointersRef.current.size >= 2 || (pointersRef.current.size === 1 && g.hasDragged);
    const active = pointerInteracting || zoomRef.current.scale > ZOOM_ACTIVE_EPSILON;
    if (active !== interactingRef.current) {
      interactingRef.current = active;
      latestRef.current.onInteractionChange?.(active);
    }
  };

  // Synchronously reset track & zoom AFTER React swaps spread DOM and BEFORE browser paint.
  useLayoutEffect(() => {
    animator.cancel();
    animator.applyTrackOffset(0);
    zoomRef.current = { scale: 1, x: 0, y: 0 };
    animator.applyZoomTransform();
    syncInteraction();
  }, [spreadKey, mode, fitMode]);

  useEffect(() => {
    return () => {
      animator.cancel();
      if (interactingRef.current) {
        interactingRef.current = false;
        latestRef.current.onInteractionChange?.(false);
      }
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const g = gestureRef.current;

    if (pointersRef.current.size === 1) {
      const interruptedSlide = animator.isSliding();
      animator.cancel();

      g.startX = e.clientX;
      g.startY = e.clientY;
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      g.startTime = performance.now();
      g.lastMoveTime = g.startTime;
      g.startDragX = interruptedSlide ? dragXRef.current : 0;
      g.startTx = zoomRef.current.x;
      g.startTy = zoomRef.current.y;
      g.vx = 0;
      g.vy = 0;
      g.hasDragged = interruptedSlide;
      g.isHorizontalSlide = interruptedSlide;
      g.wasPinching = false;
    } else if (pointersRef.current.size === 2) {
      animator.cancel();
      if (dragXRef.current !== 0) animator.applyTrackOffset(0);

      const pts = Array.from(pointersRef.current.values());
      g.pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      g.pinchPrevMidX = (pts[0].x + pts[1].x) / 2;
      g.pinchPrevMidY = (pts[0].y + pts[1].y) / 2;
      g.wasPinching = true;
      g.hasDragged = true;
      g.isHorizontalSlide = false;
    }
    syncInteraction();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      if (g.pinchPrevDist > 0) {
        const rect = containerRef.current?.getBoundingClientRect() ?? null;
        zoomRef.current = computePinchZoom(
          zoomRef.current,
          { x: g.pinchPrevMidX, y: g.pinchPrevMidY },
          { x: midX, y: midY },
          dist / g.pinchPrevDist,
          rect
        );
        animator.applyZoomTransform();
        syncInteraction();
      }

      g.pinchPrevDist = dist;
      g.pinchPrevMidX = midX;
      g.pinchPrevMidY = midY;
      g.hasDragged = true;
      return;
    }

    if (pointersRef.current.size !== 1) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const now = performance.now();
    const dt = Math.max(1, now - g.lastMoveTime);

    if (!g.hasDragged && (Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX)) {
      g.hasDragged = true;
      syncInteraction();
      if (zoomRef.current.scale <= ZOOM_ACTIVE_EPSILON && Math.abs(dx) >= Math.abs(dy)) {
        g.isHorizontalSlide = true;
      }
    }

    if (!g.hasDragged) return;

    if (zoomRef.current.scale > ZOOM_ACTIVE_EPSILON) {
      g.vx = (e.clientX - g.lastX) / dt;
      g.vy = (e.clientY - g.lastY) / dt;
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      g.lastMoveTime = now;

      const rect = containerRef.current?.getBoundingClientRect();
      const clamped = rect
        ? clampZoomOffset(zoomRef.current.scale, g.startTx + dx, g.startTy + dy, rect.width, rect.height)
        : { x: g.startTx + dx, y: g.startTy + dy };
      zoomRef.current.x = clamped.x;
      zoomRef.current.y = clamped.y;
      animator.applyZoomTransform();
      return;
    }

    if (g.isHorizontalSlide) {
      const visualOffset = applyEdgeDragResistance(
        g.startDragX + dx,
        latestRef.current.leftHasTarget,
        latestRef.current.rightHasTarget
      );
      animator.applyTrackOffset(visualOffset);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);

    const g = gestureRef.current;

    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0];
      g.startX = remaining.x;
      g.startY = remaining.y;
      g.lastX = remaining.x;
      g.lastY = remaining.y;
      g.startTx = zoomRef.current.x;
      g.startTy = zoomRef.current.y;
      g.vx = 0;
      g.vy = 0;
      syncInteraction();
      return;
    }

    if (pointersRef.current.size > 0) {
      syncInteraction();
      return;
    }

    syncInteraction();

    if (!g.hasDragged && !g.wasPinching) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const relX = (e.clientX - rect.left) / rect.width;
      const action = resolveHorizontalTapZone(
        relX,
        latestRef.current.rtl,
        latestRef.current.tapTurnEnabled,
        zoomRef.current.scale > ZOOM_ACTIVE_EPSILON
      );
      if (action === 'next') latestRef.current.onNext();
      else if (action === 'prev') latestRef.current.onPrev();
      else latestRef.current.onToggleHud();
      return;
    }

    if (zoomRef.current.scale > ZOOM_ACTIVE_EPSILON) {
      if (performance.now() - g.lastMoveTime < 80) {
        animator.startZoomInertia(g.vx, g.vy);
      }
      return;
    }

    if (g.isHorizontalSlide) {
      const viewportW = containerRef.current?.clientWidth || window.innerWidth || 1;
      const totalDx = g.startDragX + (e.clientX - g.startX);
      const elapsed = performance.now() - g.startTime;
      const release = resolveSlideRelease(
        totalDx,
        elapsed,
        viewportW,
        latestRef.current.rtl,
        latestRef.current.leftHasTarget,
        latestRef.current.rightHasTarget
      );

      if (release.action === 'commit') {
        animator.animateTrackTo(release.targetX, () => {
          if (release.turnDir === 'next') latestRef.current.onNext();
          else latestRef.current.onPrev();
        });
      } else if (release.action === 'boundary') {
        animator.animateTrackTo(0);
        if (release.turnDir === 'next') latestRef.current.onNext();
        else latestRef.current.onPrev();
      } else if (dragXRef.current !== 0) {
        animator.animateTrackTo(0);
      }
    }
  };

  return {
    containerRef,
    trackRef,
    centerStageRef,
    pointerHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerUp,
    },
  };
}
