import type React from 'react';
import { useEffect, useRef } from 'react';

const DRAG_THRESHOLD_PX = 6;
const CLICK_SUPPRESS_MS = 50;

export interface HorizontalDragTarget {
  scrollLeft: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  style: { scrollSnapType: string };
}

export interface HorizontalDragEventWindow {
  addEventListener: (type: string, listener: (ev: PointerEvent) => void) => void;
  removeEventListener: (type: string, listener: (ev: PointerEvent) => void) => void;
}

export interface HorizontalDragController {
  onPointerDown: (e: Pick<PointerEvent, 'pointerType' | 'button' | 'clientX'>) => void;
  onClickCapture: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
  onDragStart: (e: { preventDefault: () => void }) => void;
  cleanup: () => void;
}

/**
 * Pure pointer-drag controller enabling desktop mouse drag-to-scroll on a
 * horizontal container while leaving touch scrolling and small clicks intact.
 */
export function createHorizontalDragController(
  getTarget: () => HorizontalDragTarget | null,
  getWindow: () => HorizontalDragEventWindow | null = () =>
    typeof window !== 'undefined' ? window : null
): HorizontalDragController {
  let drag: { x: number; sl: number } | null = null;
  let moved = false;
  let resetTimer: ReturnType<typeof setTimeout> | null = null;
  let activeCleanup: (() => void) | null = null;

  const detachListeners = () => {
    activeCleanup?.();
    activeCleanup = null;
  };

  const restoreSnap = () => {
    const target = getTarget();
    if (target && target.style.scrollSnapType === 'none') {
      target.style.scrollSnapType = '';
    }
  };

  const cleanup = () => {
    detachListeners();
    restoreSnap();
    drag = null;
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }
  };

  const onPointerDown = (e: Pick<PointerEvent, 'pointerType' | 'button' | 'clientX'>) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const target = getTarget();
    const win = getWindow();
    if (!target || !win) return;
    if (target.scrollWidth <= target.clientWidth) return;

    detachListeners();
    if (resetTimer !== null) {
      clearTimeout(resetTimer);
      resetTimer = null;
    }

    drag = { x: e.clientX, sl: target.scrollLeft };
    moved = false;

    const onMove = (ev: PointerEvent) => {
      if (!drag) return;
      const sc = getTarget();
      if (!sc) return;
      const dx = ev.clientX - drag.x;
      if (!moved && Math.abs(dx) > DRAG_THRESHOLD_PX) {
        moved = true;
        sc.style.scrollSnapType = 'none';
      }
      if (moved) {
        sc.scrollLeft = drag.sl - dx;
      }
    };

    const onUp = () => {
      detachListeners();
      restoreSnap();
      drag = null;
      resetTimer = setTimeout(() => {
        moved = false;
        resetTimer = null;
      }, CLICK_SUPPRESS_MS);
    };

    activeCleanup = () => {
      win.removeEventListener('pointermove', onMove);
      win.removeEventListener('pointerup', onUp);
      win.removeEventListener('pointercancel', onUp);
    };

    win.addEventListener('pointermove', onMove);
    win.addEventListener('pointerup', onUp);
    win.addEventListener('pointercancel', onUp);
  };

  const onClickCapture = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
    if (moved) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const onDragStart = (e: { preventDefault: () => void }) => {
    e.preventDefault();
  };

  return { onPointerDown, onClickCapture, onDragStart, cleanup };
}

/**
 * Adds desktop mouse drag-to-scroll handlers to a horizontally scrollable element.
 * Mirrors the reader's thumbnail strip behavior (`useThumbStripController`).
 */
export function useHorizontalDragScroll(scrollerRef: React.RefObject<HTMLDivElement | null>) {
  const controllerRef = useRef<HorizontalDragController | null>(null);

  useEffect(() => {
    const controller = createHorizontalDragController(() => scrollerRef.current);
    controllerRef.current = controller;
    return () => {
      controller.cleanup();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [scrollerRef]);

  return {
    handlers: {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => controllerRef.current?.onPointerDown(e),
      onClickCapture: (e: React.MouseEvent<HTMLDivElement>) => controllerRef.current?.onClickCapture(e),
      onDragStart: (e: React.DragEvent<HTMLDivElement>) => controllerRef.current?.onDragStart(e),
    },
  };
}
