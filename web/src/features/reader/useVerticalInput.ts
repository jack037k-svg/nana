import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import type { VerticalTapDirection } from '@/stores/settings';
import { DRAG_THRESHOLD_PX, resolveVerticalReaderTapAction } from './gestureMath';

const TOUCH_INERTIA_COOLDOWN_MS = 350;
const WHEEL_COOLDOWN_MS = 400;
const KEYBOARD_ARROW_SCROLL_PX = 120;

interface UseVerticalInputOptions {
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  keyboardEnabled: boolean;
  tapTurnEnabled: boolean;
  verticalTapDirection: VerticalTapDirection;
  releaseAnchorLock: () => void;
  triggerVerticalStep: (direction: 'prev' | 'next') => void;
  onToggleHud: () => void;
  onReachStart: () => void;
  onReachEnd: () => void;
  onInteractionChange?: (active: boolean) => void;
}

export function useVerticalInput({
  scrollerRef,
  keyboardEnabled,
  tapTurnEnabled,
  verticalTapDirection,
  releaseAnchorLock,
  triggerVerticalStep,
  onToggleHud,
  onReachStart,
  onReachEnd,
  onInteractionChange,
}: UseVerticalInputOptions) {
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);
  const cooldownTimerRef = useRef<number | null>(null);
  const interactingRef = useRef(false);
  const wheelLockRef = useRef(0);

  const latestRef = useRef({
    tapTurnEnabled,
    verticalTapDirection,
    onToggleHud,
    onReachStart,
    onReachEnd,
    onInteractionChange,
  });
  useEffect(() => {
    latestRef.current = {
      tapTurnEnabled,
      verticalTapDirection,
      onToggleHud,
      onReachStart,
      onReachEnd,
      onInteractionChange,
    };
  });

  const setInteracting = useCallback((active: boolean) => {
    if (active !== interactingRef.current) {
      interactingRef.current = active;
      latestRef.current.onInteractionChange?.(active);
    }
  }, []);

  const clearCooldown = useCallback(() => {
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
  }, []);

  const scheduleInteractionRelease = useCallback(
    (delayMs: number) => {
      clearCooldown();
      cooldownTimerRef.current = window.setTimeout(() => {
        cooldownTimerRef.current = null;
        if (!draggingRef.current) setInteracting(false);
      }, delayMs);
    },
    [clearCooldown, setInteracting]
  );

  const beginDragInteraction = () => {
    draggingRef.current = true;
    releaseAnchorLock();
    clearCooldown();
    setInteracting(true);
  };

  useEffect(() => {
    return () => {
      clearCooldown();
      if (interactingRef.current) {
        interactingRef.current = false;
        latestRef.current.onInteractionChange?.(false);
      }
    };
  }, [clearCooldown]);

  // PC keyboard navigation in vertical mode (ArrowUp/Down smooth scroll; Space/PageUp/PageDown step)
  useEffect(() => {
    if (!keyboardEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }

      const scroller = scrollerRef.current;
      if (!scroller) return;

      if (e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        triggerVerticalStep(e.key === ' ' && e.shiftKey ? 'prev' : 'next');
        return;
      }
      if (e.key === 'PageUp') {
        e.preventDefault();
        triggerVerticalStep('prev');
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        releaseAnchorLock();
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll <= 0 || scroller.scrollTop >= maxScroll - 2) {
          latestRef.current.onReachEnd();
        } else {
          scroller.scrollBy({ top: KEYBOARD_ARROW_SCROLL_PX, behavior: 'smooth' });
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        releaseAnchorLock();
        if (scroller.scrollTop <= 2) {
          latestRef.current.onReachStart();
        } else {
          scroller.scrollBy({ top: -KEYBOARD_ARROW_SCROLL_PX, behavior: 'smooth' });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [keyboardEnabled, scrollerRef, releaseAnchorLock, triggerVerticalStep]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointerDownRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_THRESHOLD_PX) {
      beginDragInteraction();
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    pointerDownRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      scheduleInteractionRelease(TOUCH_INERTIA_COOLDOWN_MS);
    }
    if (!start) return;

    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    const elapsed = performance.now() - start.time;
    if (dist > DRAG_THRESHOLD_PX || elapsed > 320) return;

    const scroller = scrollerRef.current;
    if (!scroller) return;

    const rect = scroller.getBoundingClientRect();
    const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    const relY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
    const action = resolveVerticalReaderTapAction(
      relX,
      relY,
      latestRef.current.tapTurnEnabled,
      latestRef.current.verticalTapDirection
    );

    if (action === 'prev' || action === 'next') {
      triggerVerticalStep(action);
      return;
    }

    latestRef.current.onToggleHud();
  };

  const onPointerCancel = () => {
    pointerDownRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      scheduleInteractionRelease(TOUCH_INERTIA_COOLDOWN_MS);
    }
  };

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      beginDragInteraction();
      return;
    }
    const t = e.touches[0];
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      beginDragInteraction();
      return;
    }
    const start = touchStartRef.current;
    const t = e.touches[0];
    if (!start || !t) return;
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > DRAG_THRESHOLD_PX) {
      beginDragInteraction();
    }
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length > 0) return;
    touchStartRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      scheduleInteractionRelease(TOUCH_INERTIA_COOLDOWN_MS);
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (Math.abs(e.deltaY) > 0) {
      releaseAnchorLock();
    }
    if (Math.abs(e.deltaY) > 5) {
      setInteracting(true);
      scheduleInteractionRelease(WHEEL_COOLDOWN_MS);
    }
    const now = Date.now();
    if (now - wheelLockRef.current < 260) return;
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    if (e.deltaY > 25 && (maxScroll <= 0 || scroller.scrollTop >= maxScroll - 2)) {
      wheelLockRef.current = now;
      latestRef.current.onReachEnd();
    } else if (e.deltaY < -25 && scroller.scrollTop <= 2) {
      wheelLockRef.current = now;
      latestRef.current.onReachStart();
    }
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel: onTouchEnd,
    onWheel,
  };
}
