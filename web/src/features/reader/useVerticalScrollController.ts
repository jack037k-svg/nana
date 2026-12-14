import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FitMode, VerticalTapDirection } from '@/stores/settings';
import {
  computeCenteredScrollTop,
  computeShortArchiveAutoScrollThreshold,
  findCenterPageIndex,
  resolveVerticalStepAction,
  type VerticalSpan,
} from './engine';
import { DRAG_THRESHOLD_PX, resolveVerticalReaderTapAction } from './gestureMath';

const TOUCH_INERTIA_COOLDOWN_MS = 350;
const WHEEL_COOLDOWN_MS = 400;
const PROGRAMMATIC_SCROLL_WINDOW_MS = 140;
const KEYBOARD_ARROW_SCROLL_PX = 120;

interface UseVerticalScrollControllerOptions {
  pageCount: number;
  currentPage: number;
  jumpNonce: number;
  gapless: boolean;
  fitMode: FitMode;
  dimensionsVersion: number;
  tapTurnEnabled: boolean;
  verticalTapDirection: VerticalTapDirection;
  keyboardEnabled: boolean;
  autoScrollActive: boolean;
  autoScrollSpeed: number;
  onPageChange: (page: number) => void;
  onToggleHud: () => void;
  onReachStart: () => void;
  onReachEnd: () => void;
  onInteractionChange?: (active: boolean) => void;
}

export function useVerticalScrollController({
  pageCount,
  currentPage,
  jumpNonce,
  gapless,
  fitMode,
  dimensionsVersion,
  tapTurnEnabled,
  verticalTapDirection,
  keyboardEnabled,
  autoScrollActive,
  autoScrollSpeed,
  onPageChange,
  onToggleHud,
  onReachStart,
  onReachEnd,
  onInteractionChange,
}: UseVerticalScrollControllerOptions) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const topSpacerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const pageRefCallbacksRef = useRef<Map<number, (node: HTMLDivElement | null) => void>>(new Map());
  const observedHeightsRef = useRef<Map<number, number>>(new Map());
  const itemResizeObserverRef = useRef<ResizeObserver | null>(null);

  const [layoutMetrics, setLayoutMetrics] = useState({ viewportHeight: 0, columnWidth: 0 });
  const layoutMetricsRef = useRef({ viewportHeight: 0, columnWidth: 0 });

  const anchorLockRef = useRef<number | null>(null);
  const programmaticTargetRef = useRef<{ top: number; expiresAt: number } | null>(null);
  const lastScrollHeightRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const draggingRef = useRef(false);
  const cooldownTimerRef = useRef<number | null>(null);
  const interactingRef = useRef(false);
  const wheelLockRef = useRef(0);
  const endTriggeredRef = useRef(false);
  const mountedLayoutModeRef = useRef(false);

  const latestRef = useRef({
    pageCount,
    currentPage,
    tapTurnEnabled,
    verticalTapDirection,
    onPageChange,
    onToggleHud,
    onReachStart,
    onReachEnd,
    onInteractionChange,
  });
  latestRef.current = {
    pageCount,
    currentPage,
    tapTurnEnabled,
    verticalTapDirection,
    onPageChange,
    onToggleHud,
    onReachStart,
    onReachEnd,
    onInteractionChange,
  };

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

  const releaseAnchorLock = useCallback(() => {
    anchorLockRef.current = null;
    programmaticTargetRef.current = null;
  }, []);

  const syncLayoutMetrics = useCallback(() => {
    const scroller = scrollerRef.current;
    const column = columnRef.current;
    if (!scroller || !column) return false;
    const nextViewH = scroller.clientHeight;
    const nextColW = column.clientWidth;
    const prev = layoutMetricsRef.current;
    if (Math.abs(nextViewH - prev.viewportHeight) < 0.5 && Math.abs(nextColW - prev.columnWidth) < 0.5) {
      return false;
    }
    layoutMetricsRef.current = { viewportHeight: nextViewH, columnWidth: nextColW };
    setLayoutMetrics({ viewportHeight: nextViewH, columnWidth: nextColW });
    return true;
  }, []);

  const writeScrollTop = useCallback((targetTop: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    lastScrollHeightRef.current = scroller.scrollHeight;
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const clamped = Math.min(maxScroll, Math.max(0, targetTop));
    if (Math.abs(scroller.scrollTop - clamped) < 0.5) return;
    scroller.scrollTop = clamped;
    programmaticTargetRef.current = {
      top: scroller.scrollTop,
      expiresAt: performance.now() + PROGRAMMATIC_SCROLL_WINDOW_MS,
    };
  }, []);

  const getPageSpan = useCallback((page: number): VerticalSpan | null => {
    const scroller = scrollerRef.current;
    const el = pageRefs.current.get(page);
    if (!scroller || !el) return null;
    const sRect = scroller.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const top = eRect.top - sRect.top + scroller.scrollTop;
    return { top, bottom: top + eRect.height };
  }, []);

  const alignToPage = useCallback(
    (page: number) => {
      const scroller = scrollerRef.current;
      const span = getPageSpan(page);
      if (!scroller || !span) return;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const targetTop = computeCenteredScrollTop(
        span.top,
        span.bottom - span.top,
        scroller.clientHeight,
        maxScroll
      );
      writeScrollTop(targetTop);
    },
    [getPageSpan, writeScrollTop]
  );

  const jumpToTargetPage = useCallback(
    (page: number) => {
      const clamped = Math.min(Math.max(1, page), Math.max(1, latestRef.current.pageCount));
      anchorLockRef.current = clamped;
      endTriggeredRef.current = false;
      latestRef.current.onPageChange(clamped);
      alignToPage(clamped);
    },
    [alignToPage]
  );

  const triggerVerticalStep = useCallback(
    (direction: 'prev' | 'next') => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const step = resolveVerticalStepAction(
        direction,
        latestRef.current.currentPage,
        latestRef.current.pageCount,
        getPageSpan(latestRef.current.currentPage),
        scroller.scrollTop,
        scroller.clientHeight,
        maxScroll
      );

      if (step.type === 'boundary') {
        if (step.edge === 'start') latestRef.current.onReachStart();
        else latestRef.current.onReachEnd();
        return;
      }
      if (step.type === 'scroll') {
        releaseAnchorLock();
        scroller.scrollTo({ top: step.top, behavior: 'smooth' });
        return;
      }
      jumpToTargetPage(step.page);
    },
    [getPageSpan, jumpToTargetPage, releaseAnchorLock]
  );

  // Cleanup timers and rAF on unmount
  useEffect(() => {
    return () => {
      clearCooldown();
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      if (interactingRef.current) {
        interactingRef.current = false;
        latestRef.current.onInteractionChange?.(false);
      }
    };
  }, [clearCooldown]);

  // Track scroller viewport height and column width synchronously before paint; re-center on resize
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const column = columnRef.current;
    if (!scroller || !column) return;

    syncLayoutMetrics();

    const observer = new ResizeObserver(() => {
      const changed = syncLayoutMetrics();
      if (!changed) return;
      const targetPage = anchorLockRef.current ?? latestRef.current.currentPage;
      anchorLockRef.current = targetPage;
    });

    observer.observe(scroller);
    observer.observe(column);
    return () => observer.disconnect();
  }, [syncLayoutMetrics]);

  // Observe top spacer and page elements to maintain anchor lock or compensate above-viewport resizes
  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      const scroller = scrollerRef.current;
      if (!scroller) return;

      let aboveDelta = 0;
      const activePage = latestRef.current.currentPage;
      const atTopEdge = scroller.scrollTop <= 2;

      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = Number(el.dataset.resizeKey);
        if (Number.isNaN(key)) continue;
        const nextH = el.getBoundingClientRect().height;
        const prevH = observedHeightsRef.current.get(key);
        observedHeightsRef.current.set(key, nextH);
        if (prevH === undefined) continue;
        const delta = nextH - prevH;
        if (Math.abs(delta) < 0.5) continue;

        if (key < activePage && !(key === 0 && atTopEdge)) {
          aboveDelta += delta;
        }
      }

      if (anchorLockRef.current !== null) {
        alignToPage(anchorLockRef.current);
        return;
      }

      if (Math.abs(aboveDelta) >= 0.5) {
        writeScrollTop(scroller.scrollTop + aboveDelta);
      }
    });

    itemResizeObserverRef.current = observer;

    if (topSpacerRef.current) {
      observedHeightsRef.current.set(0, topSpacerRef.current.getBoundingClientRect().height);
      observer.observe(topSpacerRef.current);
    }
    for (const [pageIdx, el] of pageRefs.current.entries()) {
      observedHeightsRef.current.set(pageIdx, el.getBoundingClientRect().height);
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      itemResizeObserverRef.current = null;
    };
  }, [alignToPage, writeScrollTop]);

  // Center target page on initial load or explicit slider / thumb / keyboard / page-auto-scroll jump
  useLayoutEffect(() => {
    if (pageCount <= 0) return;
    anchorLockRef.current = currentPage;
    endTriggeredRef.current = false;
    alignToPage(currentPage);
  }, [jumpNonce, pageCount, alignToPage]);

  // Preserve centered page when toggling gapless or fitMode
  useLayoutEffect(() => {
    if (!mountedLayoutModeRef.current) {
      mountedLayoutModeRef.current = true;
      return;
    }
    if (pageCount <= 0) return;
    const targetPage = anchorLockRef.current ?? latestRef.current.currentPage;
    anchorLockRef.current = targetPage;
    syncLayoutMetrics();
    alignToPage(targetPage);
  }, [gapless, fitMode, pageCount, alignToPage, syncLayoutMetrics]);

  // Re-center synchronously before paint whenever viewport/column metrics commit while anchor-locked
  useLayoutEffect(() => {
    if (anchorLockRef.current !== null) {
      alignToPage(anchorLockRef.current);
    }
  }, [layoutMetrics.viewportHeight, layoutMetrics.columnWidth, alignToPage]);

  // Re-center synchronously before paint whenever newly measured dimensions commit while anchor-locked
  useLayoutEffect(() => {
    if (anchorLockRef.current !== null) {
      alignToPage(anchorLockRef.current);
    }
  }, [dimensionsVersion, alignToPage]);

  // Re-align immediately when an image finishes loading while anchor-locked
  const handlePageImageLoaded = useCallback(() => {
    if (anchorLockRef.current !== null) {
      alignToPage(anchorLockRef.current);
    }
  }, [alignToPage]);

  // Sync active page on user / continuous scroll using viewport centerline binary search
  const handleScroll = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const prog = programmaticTargetRef.current;
    if (prog) {
      if (performance.now() <= prog.expiresAt && Math.abs(scroller.scrollTop - prog.top) <= 2) {
        lastScrollHeightRef.current = scroller.scrollHeight;
        return;
      }
      programmaticTargetRef.current = null;
    }

    if (anchorLockRef.current !== null) {
      if (
        lastScrollHeightRef.current > 0 &&
        Math.abs(scroller.scrollHeight - lastScrollHeightRef.current) >= 0.5
      ) {
        lastScrollHeightRef.current = scroller.scrollHeight;
        alignToPage(anchorLockRef.current);
        return;
      }
      anchorLockRef.current = null;
    }

    lastScrollHeightRef.current = scroller.scrollHeight;

    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollerRef.current;
      if (!el || anchorLockRef.current !== null) return;
      const count = latestRef.current.pageCount;
      if (count <= 0) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const centerY = el.scrollTop + el.clientHeight / 2;
      const nextPage = findCenterPageIndex(count, getPageSpan, centerY, el.scrollTop, maxScroll);
      if (nextPage !== latestRef.current.currentPage) {
        latestRef.current.onPageChange(nextPage);
      }
    });
  }, [alignToPage, getPageSpan]);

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
  }, [keyboardEnabled, releaseAnchorLock, triggerVerticalStep]);

  // Continuous smooth auto-scroll in vertical mode (when autoScrollVerticalMode === 'continuous')
  useEffect(() => {
    if (!autoScrollActive) {
      endTriggeredRef.current = false;
      return;
    }
    const scroller = scrollerRef.current;
    if (!scroller) return;

    releaseAnchorLock();

    let rafId = 0;
    let lastTs = 0;
    let subPixelAcc = 0;
    let shortScrollAcc = 0;

    const step = (ts: number) => {
      if (lastTs === 0) {
        lastTs = ts;
        rafId = requestAnimationFrame(step);
        return;
      }
      const dtSec = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;

      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) {
        if (latestRef.current.pageCount > 0 && scroller.clientHeight > 0) {
          shortScrollAcc += autoScrollSpeed * dtSec;
          if (shortScrollAcc >= computeShortArchiveAutoScrollThreshold(scroller.clientHeight)) {
            if (!endTriggeredRef.current) {
              endTriggeredRef.current = true;
              latestRef.current.onReachEnd();
            }
            return;
          }
        }
        rafId = requestAnimationFrame(step);
        return;
      }

      shortScrollAcc = 0;
      if (scroller.scrollTop >= maxScroll - 2) {
        if (!endTriggeredRef.current) {
          endTriggeredRef.current = true;
          latestRef.current.onReachEnd();
        }
        return;
      }

      subPixelAcc += autoScrollSpeed * dtSec;
      const wholePx = Math.floor(subPixelAcc);
      if (wholePx >= 1) {
        subPixelAcc -= wholePx;
        scroller.scrollTop += wholePx;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [autoScrollActive, autoScrollSpeed, pageCount, releaseAnchorLock]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointerDownRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownRef.current;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_THRESHOLD_PX) {
      draggingRef.current = true;
      releaseAnchorLock();
      clearCooldown();
      setInteracting(true);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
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

  const handlePointerCancel = () => {
    pointerDownRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      scheduleInteractionRelease(TOUCH_INERTIA_COOLDOWN_MS);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      draggingRef.current = true;
      releaseAnchorLock();
      clearCooldown();
      setInteracting(true);
      return;
    }
    const t = e.touches[0];
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      draggingRef.current = true;
      releaseAnchorLock();
      clearCooldown();
      setInteracting(true);
      return;
    }
    const start = touchStartRef.current;
    const t = e.touches[0];
    if (!start || !t) return;
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > DRAG_THRESHOLD_PX) {
      draggingRef.current = true;
      releaseAnchorLock();
      clearCooldown();
      setInteracting(true);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length > 0) return;
    touchStartRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      scheduleInteractionRelease(TOUCH_INERTIA_COOLDOWN_MS);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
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

  const registerPageRef = useCallback((pageIndex: number) => {
    let cb = pageRefCallbacksRef.current.get(pageIndex);
    if (!cb) {
      cb = (node: HTMLDivElement | null) => {
        const prev = pageRefs.current.get(pageIndex);
        if (prev && prev !== node) {
          itemResizeObserverRef.current?.unobserve(prev);
          observedHeightsRef.current.delete(pageIndex);
        }
        if (node) {
          pageRefs.current.set(pageIndex, node);
          observedHeightsRef.current.set(pageIndex, node.getBoundingClientRect().height);
          itemResizeObserverRef.current?.observe(node);
        } else {
          pageRefs.current.delete(pageIndex);
        }
      };
      pageRefCallbacksRef.current.set(pageIndex, cb);
    }
    return cb;
  }, []);

  return {
    scrollerRef,
    columnRef,
    topSpacerRef,
    layoutMetrics,
    registerPageRef,
    handlePageImageLoaded,
    scrollerHandlers: {
      onScroll: handleScroll,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerCancel,
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
      onTouchEnd: handleTouchEnd,
      onTouchCancel: handleTouchEnd,
      onWheel: handleWheel,
    },
  };
}
