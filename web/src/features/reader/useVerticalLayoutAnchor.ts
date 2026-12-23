import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FitMode } from '@/stores/settings';
import { computeCenteredScrollTop, type VerticalSpan } from './engine';

const PROGRAMMATIC_SCROLL_WINDOW_MS = 140;

interface UseVerticalLayoutAnchorOptions {
  pageCount: number;
  currentPage: number;
  jumpNonce: number;
  gapless: boolean;
  fitMode: FitMode;
  dimensionsVersion: number;
  onJumpReset: () => void;
}

function readObservedHeight(entry: ResizeObserverEntry): number {
  const borderBox = entry.borderBoxSize;
  if (borderBox && borderBox.length > 0 && borderBox[0].blockSize > 0) {
    return borderBox[0].blockSize;
  }
  return entry.contentRect.height;
}

export function useVerticalLayoutAnchor({
  pageCount,
  currentPage,
  jumpNonce,
  gapless,
  fitMode,
  dimensionsVersion,
  onJumpReset,
}: UseVerticalLayoutAnchorOptions) {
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
  const isUserScrollingRef = useRef(false);
  const mountedLayoutModeRef = useRef(false);

  const latestRef = useRef({ currentPage, onJumpReset });
  useEffect(() => {
    latestRef.current = { currentPage, onJumpReset };
  });

  const releaseAnchorLock = useCallback(() => {
    anchorLockRef.current = null;
    programmaticTargetRef.current = null;
  }, []);

  const setUserScrolling = useCallback((active: boolean) => {
    isUserScrollingRef.current = active;
  }, []);

  const isAnchorLocked = useCallback(() => anchorLockRef.current !== null, []);

  const clearObservedHeights = useCallback(() => {
    observedHeightsRef.current.clear();
  }, []);

  const syncLayoutMetrics = useCallback(() => {
    const scroller = scrollerRef.current;
    const column = columnRef.current;
    if (!scroller || !column) return { changed: false, columnWidthChanged: false };
    const nextViewH = scroller.clientHeight;
    const nextColW = column.clientWidth;
    const prev = layoutMetricsRef.current;
    const viewChanged = Math.abs(nextViewH - prev.viewportHeight) >= 0.5;
    const colChanged = Math.abs(nextColW - prev.columnWidth) >= 0.5;
    if (!viewChanged && !colChanged) {
      return { changed: false, columnWidthChanged: false };
    }
    layoutMetricsRef.current = { viewportHeight: nextViewH, columnWidth: nextColW };
    setLayoutMetrics({ viewportHeight: nextViewH, columnWidth: nextColW });
    return { changed: true, columnWidthChanged: colChanged };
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

  const lockAnchorToPage = useCallback(
    (page: number) => {
      anchorLockRef.current = page;
      alignToPage(page);
    },
    [alignToPage]
  );

  /**
   * Handles internal programmatic/anchor-lock scroll bookkeeping.
   * Returns `true` when the scroll event was absorbed and callers should skip
   * active-page tracking.
   */
  const processScrollEvent = useCallback((scroller: HTMLDivElement): boolean => {
    const prog = programmaticTargetRef.current;
    if (prog) {
      if (performance.now() <= prog.expiresAt && Math.abs(scroller.scrollTop - prog.top) <= 2) {
        lastScrollHeightRef.current = scroller.scrollHeight;
        return true;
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
        return true;
      }
      anchorLockRef.current = null;
    }

    lastScrollHeightRef.current = scroller.scrollHeight;
    return false;
  }, [alignToPage]);

  // Track scroller viewport height and column width synchronously before paint.
  // Only re-lock/re-center on columnWidth changes (orientation/layout change) or
  // when already anchor-locked, preserving reading offset on mobile URL-bar resize.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const column = columnRef.current;
    if (!scroller || !column) return;

    syncLayoutMetrics();

    const observer = new ResizeObserver(() => {
      const { changed, columnWidthChanged } = syncLayoutMetrics();
      if (!changed) return;
      if (columnWidthChanged || anchorLockRef.current !== null) {
        const targetPage = anchorLockRef.current ?? latestRef.current.currentPage;
        anchorLockRef.current = targetPage;
      }
    });

    observer.observe(scroller);
    observer.observe(column);
    return () => observer.disconnect();
  }, [syncLayoutMetrics]);

  // Observe top spacer and page elements without forcing synchronous layout on mount.
  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      const scroller = scrollerRef.current;
      if (!scroller) return;

      let aboveDelta = 0;
      const atTopEdge = scroller.scrollTop <= 2;

      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = Number(el.dataset.resizeKey);
        if (Number.isNaN(key)) continue;
        const nextH = readObservedHeight(entry);
        const prevH = observedHeightsRef.current.get(key);
        observedHeightsRef.current.set(key, nextH);
        if (prevH === undefined) continue;
        const delta = nextH - prevH;
        if (Math.abs(delta) < 0.5) continue;

        if (key === 0) {
          if (!atTopEdge) aboveDelta += delta;
        } else if (el.offsetTop + prevH <= scroller.scrollTop + 2) {
          aboveDelta += delta;
        }
      }

      if (anchorLockRef.current !== null) {
        alignToPage(anchorLockRef.current);
        return;
      }

      // Avoid writing scrollTop during active touch/wheel interaction so mobile fling isn't killed.
      if (!isUserScrollingRef.current && Math.abs(aboveDelta) >= 0.5) {
        writeScrollTop(scroller.scrollTop + aboveDelta);
      }
    });

    itemResizeObserverRef.current = observer;

    if (topSpacerRef.current) {
      observer.observe(topSpacerRef.current);
    }
    for (const el of pageRefs.current.values()) {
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
    const targetPage = latestRef.current.currentPage;
    anchorLockRef.current = targetPage;
    latestRef.current.onJumpReset();
    alignToPage(targetPage);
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
          itemResizeObserverRef.current?.observe(node);
        } else {
          pageRefs.current.delete(pageIndex);
        }
      };
      pageRefCallbacksRef.current.set(pageIndex, cb);
    }
    return cb;
  }, []);

  return useMemo(
    () => ({
      scrollerRef,
      columnRef,
      topSpacerRef,
      layoutMetrics,
      releaseAnchorLock,
      setUserScrolling,
      isAnchorLocked,
      clearObservedHeights,
      writeScrollTop,
      processScrollEvent,
      getPageSpan,
      alignToPage,
      lockAnchorToPage,
      registerPageRef,
      handlePageImageLoaded,
    }),
    [
      layoutMetrics,
      releaseAnchorLock,
      setUserScrolling,
      isAnchorLocked,
      clearObservedHeights,
      writeScrollTop,
      processScrollEvent,
      getPageSpan,
      alignToPage,
      lockAnchorToPage,
      registerPageRef,
      handlePageImageLoaded,
    ]
  );
}
