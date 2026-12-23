import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { FitMode, ReadingMode } from '@/stores/settings';
import {
  applyEdgeDragResistance,
  clampZoomOffsetToStage,
  computeWheelZoomRatio,
  computeZoomAtPoint,
  easeOutCubic,
  normalizeWheelDelta,
  resolveHorizontalTapZone,
  SLIDE_ANIM_MS,
  stepZoomInertia,
  ZOOM_ACTIVE_EPSILON,
  type ZoomStageGeometry,
  type ZoomState,
} from './gestureMath';
import {
  computePinchAnchor,
  resolveDragTransition,
  resolveSlideReleaseByVelocity,
  type GesturePhase,
  type ScrollBounds,
} from './gestureMachine';

interface UseViewportGesturesOptions {
  centerSlotRef: React.RefObject<HTMLDivElement | null>;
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
  zoomDisabled?: boolean;
  zoomResetNonce?: number;
  onZoomPercentChange?: (percent: number) => void;
}

function readZoomStageGeometry(
  container: HTMLDivElement | null,
  stage: HTMLDivElement | null,
  currentZoom: ZoomState
): ZoomStageGeometry | null {
  if (!container) return null;
  const vpRect = container.getBoundingClientRect();
  const viewport = {
    left: vpRect.left,
    top: vpRect.top,
    width: vpRect.width,
    height: vpRect.height,
  };

  if (stage) {
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width > 0 && stageRect.height > 0) {
      const scale = Math.max(0.001, currentZoom.scale);
      const contentWidth = stage.offsetWidth > 0 ? stage.offsetWidth : stageRect.width / scale;
      const contentHeight = stage.offsetHeight > 0 ? stage.offsetHeight : stageRect.height / scale;
      return {
        viewport,
        contentWidth,
        contentHeight,
        baseCenterX: stageRect.left + stageRect.width / 2 - currentZoom.x,
        baseCenterY: stageRect.top + stageRect.height / 2 - currentZoom.y,
      };
    }
  }

  return {
    viewport,
    contentWidth: viewport.width,
    contentHeight: viewport.height,
    baseCenterX: viewport.left + viewport.width / 2,
    baseCenterY: viewport.top + viewport.height / 2,
  };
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

  return useMemo<ViewportAnimator>(() => {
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
        const geo = readZoomStageGeometry(containerRef.current, centerStageRef.current, zoomRef.current);
        if (!geo) {
          inertiaRafRef.current = 0;
          return;
        }
        const next = stepZoomInertia(
          zoomRef.current,
          vx,
          vy,
          now - lastTs,
          geo.viewport.width,
          geo.viewport.height,
          geo
        );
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
  }, [containerRef, trackRef, centerStageRef]);
}

function readScrollBounds(el: HTMLDivElement | null): ScrollBounds | null {
  if (!el) return null;
  return {
    scrollLeft: el.scrollLeft,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  };
}

export function useViewportGestures({
  centerSlotRef,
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
  zoomDisabled = false,
  zoomResetNonce = 0,
  onZoomPercentChange,
}: UseViewportGesturesOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const centerStageRef = useRef<HTMLDivElement>(null);

  const animator = useViewportAnimator(containerRef, trackRef, centerStageRef);
  const { dragXRef, zoomRef } = animator;

  const latestRef = useRef({
    fitMode,
    rtl,
    tapTurnEnabled,
    leftHasTarget,
    rightHasTarget,
    zoomDisabled,
    onNext,
    onPrev,
    onToggleHud,
    onInteractionChange,
    onZoomPercentChange,
  });
  useEffect(() => {
    latestRef.current = {
      fitMode,
      rtl,
      tapTurnEnabled,
      leftHasTarget,
      rightHasTarget,
      zoomDisabled,
      onNext,
      onPrev,
      onToggleHud,
      onInteractionChange,
      onZoomPercentChange,
    };
  });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const interactingRef = useRef(false);
  const lastZoomPercentRef = useRef(100);

  const gestureRef = useRef({
    phase: 'idle' as GesturePhase,
    capturedPointerId: null as number | null,
    startX: 0,
    startY: 0,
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
    wasPinching: false,
  });

  const syncInteraction = useMemo(
    () => () => {
      const g = gestureRef.current;
      const isZoomed = zoomRef.current.scale > ZOOM_ACTIVE_EPSILON;
      const pointerInteracting =
        pointersRef.current.size >= 2 ||
        g.phase === 'sliding' ||
        g.phase === 'panning' ||
        g.phase === 'pinching';
      const active = pointerInteracting || isZoomed;
      if (active !== interactingRef.current) {
        interactingRef.current = active;
        latestRef.current.onInteractionChange?.(active);
      }

      const container = containerRef.current;
      if (container) {
        container.style.cursor = isZoomed ? (g.phase === 'panning' ? 'grabbing' : 'grab') : '';
      }

      const percent = isZoomed ? Math.round(zoomRef.current.scale * 100) : 100;
      if (percent !== lastZoomPercentRef.current) {
        lastZoomPercentRef.current = percent;
        latestRef.current.onZoomPercentChange?.(percent);
      }
    },
    [zoomRef]
  );

  const capturePointer = (target: HTMLDivElement, pointerId: number) => {
    if (gestureRef.current.capturedPointerId === pointerId) return;
    try {
      target.setPointerCapture(pointerId);
      gestureRef.current.capturedPointerId = pointerId;
    } catch {
      // Ignore synthetic pointer capture failures
    }
  };

  const releaseCapturedPointer = (target: HTMLDivElement, pointerId?: number) => {
    const id = pointerId ?? gestureRef.current.capturedPointerId;
    if (id === null) return;
    if (gestureRef.current.capturedPointerId === id) {
      gestureRef.current.capturedPointerId = null;
    }
    try {
      if (target.hasPointerCapture?.(id)) {
        target.releasePointerCapture(id);
      }
    } catch {
      // Ignore synthetic pointer release failures
    }
  };

  const resetGestureState = () => {
    const g = gestureRef.current;
    g.phase = 'idle';
    g.capturedPointerId = null;
    g.vx = 0;
    g.vy = 0;
    g.wasPinching = false;
  };

  // Synchronously reset track & zoom AFTER React swaps spread DOM and BEFORE browser paint.
  useLayoutEffect(() => {
    animator.cancel();
    animator.applyTrackOffset(0);
    zoomRef.current = { scale: 1, x: 0, y: 0 };
    animator.applyZoomTransform();
    syncInteraction();
  }, [spreadKey, mode, fitMode, zoomResetNonce, animator, zoomRef, syncInteraction]);

  useEffect(() => {
    return () => {
      animator.cancel();
      if (interactingRef.current) {
        interactingRef.current = false;
        latestRef.current.onInteractionChange?.(false);
      }
      if (lastZoomPercentRef.current !== 100) {
        lastZoomPercentRef.current = 100;
        latestRef.current.onZoomPercentChange?.(100);
      }
    };
  }, [animator]);

  // Attach non-passive wheel listener so Ctrl+wheel prevents browser zoom
  // and normal wheel pans when zoomed in.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (latestRef.current.zoomDisabled) return;

      if (e.ctrlKey) {
        e.preventDefault();
        animator.cancel();
        if (dragXRef.current !== 0) animator.applyTrackOffset(0);
        const geo = readZoomStageGeometry(container, centerStageRef.current, zoomRef.current);
        const ratio = computeWheelZoomRatio(
          e.deltaY,
          e.deltaMode,
          geo?.viewport.height || window.innerHeight || 800
        );
        const focal = { x: e.clientX, y: e.clientY };
        zoomRef.current = computeZoomAtPoint(zoomRef.current, focal, focal, ratio, geo);
        animator.applyZoomTransform();
        syncInteraction();
        return;
      }

      if (zoomRef.current.scale > ZOOM_ACTIVE_EPSILON) {
        e.preventDefault();
        animator.cancel();
        const geo = readZoomStageGeometry(container, centerStageRef.current, zoomRef.current);
        const vpW = geo?.viewport.width || window.innerWidth || 800;
        const vpH = geo?.viewport.height || window.innerHeight || 800;
        const rawDx = normalizeWheelDelta(e.deltaX, e.deltaMode, vpW);
        const rawDy = normalizeWheelDelta(e.deltaY, e.deltaMode, vpH);
        const dx = e.shiftKey && rawDx === 0 ? rawDy : rawDx;
        const dy = e.shiftKey && rawDx === 0 ? 0 : rawDy;
        const nextX = zoomRef.current.x - dx;
        const nextY = zoomRef.current.y - dy;
        const clamped = geo
          ? clampZoomOffsetToStage(zoomRef.current.scale, nextX, nextY, geo)
          : { x: nextX, y: nextY };
        zoomRef.current.x = clamped.x;
        zoomRef.current.y = clamped.y;
        animator.applyZoomTransform();
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [animator, dragXRef, zoomRef, syncInteraction]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;

    if (pointersRef.current.size === 1) {
      const interruptedSlide = animator.isSliding();
      animator.cancel();

      g.startX = e.clientX;
      g.startY = e.clientY;
      g.lastX = e.clientX;
      g.lastY = e.clientY;
      g.lastMoveTime = performance.now();
      g.startDragX = interruptedSlide ? dragXRef.current : 0;
      g.startTx = zoomRef.current.x;
      g.startTy = zoomRef.current.y;
      g.vx = 0;
      g.vy = 0;
      g.wasPinching = false;
      g.phase = interruptedSlide ? 'sliding' : 'pending';
      if (interruptedSlide || zoomRef.current.scale > ZOOM_ACTIVE_EPSILON) {
        capturePointer(e.currentTarget, e.pointerId);
      }
    } else if (pointersRef.current.size === 2) {
      animator.cancel();
      if (dragXRef.current !== 0) animator.applyTrackOffset(0);

      const pts = Array.from(pointersRef.current.values());
      const anchor = computePinchAnchor(pts[0], pts[1]);
      g.pinchPrevDist = anchor.dist;
      g.pinchPrevMidX = anchor.midX;
      g.pinchPrevMidY = anchor.midY;
      g.wasPinching = true;
      g.phase = 'pinching';
      capturePointer(e.currentTarget, e.pointerId);
    }
    syncInteraction();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;

    if (pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const anchor = computePinchAnchor(pts[0], pts[1]);

      if (g.pinchPrevDist > 0) {
        const geo = readZoomStageGeometry(containerRef.current, centerStageRef.current, zoomRef.current);
        zoomRef.current = computeZoomAtPoint(
          zoomRef.current,
          { x: g.pinchPrevMidX, y: g.pinchPrevMidY },
          { x: anchor.midX, y: anchor.midY },
          anchor.dist / g.pinchPrevDist,
          geo
        );
        animator.applyZoomTransform();
        syncInteraction();
      }

      g.pinchPrevDist = anchor.dist;
      g.pinchPrevMidX = anchor.midX;
      g.pinchPrevMidY = anchor.midY;
      g.phase = 'pinching';
      return;
    }

    if (pointersRef.current.size !== 1 || g.phase === 'idle') return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const now = performance.now();
    const dt = Math.max(1, now - g.lastMoveTime);

    if (g.phase === 'pending') {
      const decision = resolveDragTransition(
        latestRef.current.fitMode,
        zoomRef.current.scale,
        dx,
        dy,
        readScrollBounds(centerSlotRef.current)
      );
      if (decision === 'pending') return;
      if (decision === 'native') {
        g.phase = 'idle';
        syncInteraction();
        return;
      }
      g.phase = decision;
      capturePointer(e.currentTarget, e.pointerId);
      syncInteraction();
    }

    g.vx = (e.clientX - g.lastX) / dt;
    g.vy = (e.clientY - g.lastY) / dt;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    g.lastMoveTime = now;

    if (g.phase === 'panning') {
      const geo = readZoomStageGeometry(containerRef.current, centerStageRef.current, zoomRef.current);
      const clamped = geo
        ? clampZoomOffsetToStage(zoomRef.current.scale, g.startTx + dx, g.startTy + dy, geo)
        : { x: g.startTx + dx, y: g.startTy + dy };
      zoomRef.current.x = clamped.x;
      zoomRef.current.y = clamped.y;
      animator.applyZoomTransform();
      return;
    }

    if (g.phase === 'sliding') {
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
    releaseCapturedPointer(e.currentTarget, e.pointerId);

    const g = gestureRef.current;

    if (pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const anchor = computePinchAnchor(pts[0], pts[1]);
      g.pinchPrevDist = anchor.dist;
      g.pinchPrevMidX = anchor.midX;
      g.pinchPrevMidY = anchor.midY;
      g.phase = 'pinching';
      syncInteraction();
      return;
    }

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
      g.phase = zoomRef.current.scale > ZOOM_ACTIVE_EPSILON ? 'panning' : 'idle';
      syncInteraction();
      return;
    }

    const finishedPhase = g.phase;
    const wasPinching = g.wasPinching;
    const vx = g.vx;
    const vy = g.vy;
    const lastMoveTime = g.lastMoveTime;
    const startDragX = g.startDragX;
    const startX = g.startX;
    resetGestureState();
    syncInteraction();

    if (finishedPhase === 'pending' && !wasPinching) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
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

    if (finishedPhase === 'panning' || zoomRef.current.scale > ZOOM_ACTIVE_EPSILON) {
      if (performance.now() - lastMoveTime < 80) {
        animator.startZoomInertia(vx, vy);
      }
      return;
    }

    if (finishedPhase === 'sliding') {
      const viewportW = containerRef.current?.clientWidth || window.innerWidth || 1;
      const totalDx = startDragX + (e.clientX - startX);
      const release = resolveSlideReleaseByVelocity(
        totalDx,
        performance.now() - lastMoveTime < 100 ? vx : 0,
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

  const handlePointerAbort = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    releaseCapturedPointer(e.currentTarget, e.pointerId);

    const g = gestureRef.current;
    if (pointersRef.current.size >= 2) {
      const pts = Array.from(pointersRef.current.values());
      const anchor = computePinchAnchor(pts[0], pts[1]);
      g.pinchPrevDist = anchor.dist;
      g.pinchPrevMidX = anchor.midX;
      g.pinchPrevMidY = anchor.midY;
      syncInteraction();
      return;
    }
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0];
      g.startX = remaining.x;
      g.startY = remaining.y;
      g.lastX = remaining.x;
      g.lastY = remaining.y;
      g.phase = 'idle';
      syncInteraction();
      return;
    }

    const wasSliding = g.phase === 'sliding';
    resetGestureState();
    syncInteraction();
    if (wasSliding && dragXRef.current !== 0) {
      animator.animateTrackTo(0);
    }
  };

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    handlePointerAbort(e);
  };

  return {
    containerRef,
    trackRef,
    centerStageRef,
    pointerHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerAbort,
      onLostPointerCapture: handleLostPointerCapture,
    },
  };
}
