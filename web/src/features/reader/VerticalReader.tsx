import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import type { FitMode, VerticalTapDirection } from '@/stores/settings';
import {
  computeVerticalContainBox,
  computeVerticalEdgeSpacer,
  computeVerticalPageHeight,
  type PageDimensions,
  type VerticalSpan,
} from './engine';
import {
  clamp,
  computeWheelZoomRatio,
  ZOOM_ACTIVE_EPSILON,
  ZOOM_MAX,
  ZOOM_MIN,
} from './gestureMath';
import { useVerticalScrollController } from './useVerticalScrollController';

interface PendingZoomAnchor {
  pageIndex: number | null;
  pageRelY: number;
  cursorOffsetX: number;
  cursorOffsetY: number;
  dxFromCenter: number;
  prevScale: number;
  resetHorizontal?: boolean;
}

function findAnchorPageAtY(
  pageCount: number,
  getSpan: (page: number) => VerticalSpan | null,
  targetY: number
): { pageIndex: number; pageRelY: number } | null {
  if (pageCount <= 0) return null;
  let lo = 1;
  let hi = pageCount;
  let bestPage = -1;
  let bestSpan: VerticalSpan | null = null;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const span = getSpan(mid);
    if (!span) break;
    if (targetY < span.top) {
      hi = mid - 1;
    } else if (targetY > span.bottom) {
      lo = mid + 1;
    } else {
      bestPage = mid;
      bestSpan = span;
      break;
    }
  }

  if (bestPage === -1) {
    const candAbove = hi >= 1 ? getSpan(hi) : null;
    const candBelow = lo <= pageCount ? getSpan(lo) : null;
    if (candAbove && candBelow) {
      if (Math.abs(targetY - candAbove.bottom) <= Math.abs(candBelow.top - targetY)) {
        bestPage = hi;
        bestSpan = candAbove;
      } else {
        bestPage = lo;
        bestSpan = candBelow;
      }
    } else if (candAbove) {
      bestPage = hi;
      bestSpan = candAbove;
    } else if (candBelow) {
      bestPage = lo;
      bestSpan = candBelow;
    }
  }

  if (bestPage === -1 || !bestSpan) return null;
  const h = Math.max(1, bestSpan.bottom - bestSpan.top);
  return {
    pageIndex: bestPage,
    pageRelY: clamp((targetY - bestSpan.top) / h, 0, 1),
  };
}

interface VerticalReaderProps {
  pages: PageItem[];
  currentPage: number;
  gapless: boolean;
  fitMode: FitMode;
  dimensions: Record<number, PageDimensions>;
  preloadBehind: number;
  preloadAhead: number;
  jumpNonce: number;
  tapTurnEnabled: boolean;
  verticalTapDirection: VerticalTapDirection;
  keyboardEnabled: boolean;
  autoScrollActive: boolean;
  autoScrollSpeed: number;
  onPageChange: (page: number) => void;
  onPageDimensions: (pageNumber: number, dim: PageDimensions) => void;
  onToggleHud: () => void;
  onReachStart: () => void;
  onReachEnd: () => void;
  onInteractionChange?: (active: boolean) => void;
  zoomDisabled?: boolean;
  zoomResetNonce?: number;
  onZoomPercentChange?: (percent: number) => void;
}

export function VerticalReader({
  pages,
  currentPage,
  gapless,
  fitMode,
  dimensions,
  preloadBehind,
  preloadAhead,
  jumpNonce,
  tapTurnEnabled,
  verticalTapDirection,
  keyboardEnabled,
  autoScrollActive,
  autoScrollSpeed,
  onPageChange,
  onPageDimensions,
  onToggleHud,
  onReachStart,
  onReachEnd,
  onInteractionChange,
  zoomDisabled = false,
  zoomResetNonce = 0,
  onZoomPercentChange,
}: VerticalReaderProps) {
  const { t } = useI18n();
  const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});
  const [retryCounts, setRetryCounts] = useState<Record<number, number>>({});
  const [zoomScale, setZoomScale] = useState(1);
  const zoomScaleRef = useRef(1);
  const contentColumnRef = useRef<HTMLDivElement>(null);
  const pendingZoomAnchorRef = useRef<PendingZoomAnchor | null>(null);
  const lastZoomPercentRef = useRef(100);
  const prevZoomResetNonceRef = useRef(zoomResetNonce);
  const prevFitModeRef = useRef(fitMode);
  const isZoomed = zoomScale > ZOOM_ACTIVE_EPSILON;
  const dimensionsVersion = useMemo(() => Object.keys(dimensions).length, [dimensions]);

  const latestZoomRef = useRef({
    pageCount: pages.length,
    zoomDisabled,
    onZoomPercentChange,
  });
  useEffect(() => {
    zoomScaleRef.current = zoomScale;
    latestZoomRef.current = {
      pageCount: pages.length,
      zoomDisabled,
      onZoomPercentChange,
    };
  });

  const handleRetryPage = (pageIndex: number) => {
    setFailedPages((prev) => {
      if (!prev[pageIndex]) return prev;
      const next = { ...prev };
      delete next[pageIndex];
      return next;
    });
    setRetryCounts((prev) => ({ ...prev, [pageIndex]: (prev[pageIndex] ?? 0) + 1 }));
  };

  const {
    scrollerRef,
    columnRef,
    topSpacerRef,
    layoutMetrics,
    getPageSpan,
    releaseAnchorLock,
    writeScrollTop,
    clearObservedHeights,
    registerPageRef,
    handlePageImageLoaded,
    scrollerHandlers,
  } = useVerticalScrollController({
    pageCount: pages.length,
    currentPage,
    jumpNonce,
    gapless,
    fitMode,
    dimensionsVersion,
    tapTurnEnabled,
    verticalTapDirection,
    keyboardEnabled,
    isZoomed,
    autoScrollActive,
    autoScrollSpeed,
    onPageChange,
    onToggleHud,
    onReachStart,
    onReachEnd,
    onInteractionChange,
  });

  // Attach non-passive wheel listener so Ctrl+wheel prevents browser zoom
  // and scales layout dimensions around the cursor anchor.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const handleWheel = (e: WheelEvent) => {
      if (latestZoomRef.current.zoomDisabled || !e.ctrlKey) return;
      e.preventDefault();

      const prevScale = zoomScaleRef.current;
      const ratio = computeWheelZoomRatio(e.deltaY, e.deltaMode, scroller.clientHeight || window.innerHeight || 800);
      const rawNext = clamp(prevScale * ratio, ZOOM_MIN, ZOOM_MAX);
      const nextScale = rawNext <= ZOOM_ACTIVE_EPSILON ? 1 : rawNext;
      if (Math.abs(nextScale - prevScale) < 0.0005) return;

      const sRect = scroller.getBoundingClientRect();
      const cursorOffsetX = e.clientX - sRect.left;
      const cursorOffsetY = e.clientY - sRect.top;
      const targetY = scroller.scrollTop + cursorOffsetY;
      const anchor = findAnchorPageAtY(latestZoomRef.current.pageCount, getPageSpan, targetY);

      const contentEl = contentColumnRef.current;
      const cRect = contentEl ? contentEl.getBoundingClientRect() : sRect;
      const dxFromCenter = e.clientX - (cRect.left + cRect.width / 2);

      pendingZoomAnchorRef.current = {
        pageIndex: anchor?.pageIndex ?? null,
        pageRelY: anchor?.pageRelY ?? 0.5,
        cursorOffsetX,
        cursorOffsetY,
        dxFromCenter,
        prevScale,
      };
      releaseAnchorLock();
      zoomScaleRef.current = nextScale;
      setZoomScale(nextScale);
    };

    scroller.addEventListener('wheel', handleWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', handleWheel);
  }, [scrollerRef, getPageSpan, releaseAnchorLock]);

  // Reset zoom on explicit zoomResetNonce increment or fitMode change while keeping center anchor.
  useEffect(() => {
    const resetTriggered = zoomResetNonce > 0 && zoomResetNonce !== prevZoomResetNonceRef.current;
    const fitChanged = fitMode !== prevFitModeRef.current;
    prevZoomResetNonceRef.current = zoomResetNonce;
    prevFitModeRef.current = fitMode;

    if (!resetTriggered && !fitChanged) return;
    if (zoomScaleRef.current <= ZOOM_ACTIVE_EPSILON) return;

    const scroller = scrollerRef.current;
    if (scroller) {
      const centerY = scroller.scrollTop + scroller.clientHeight / 2;
      const anchor = findAnchorPageAtY(latestZoomRef.current.pageCount, getPageSpan, centerY);
      pendingZoomAnchorRef.current = {
        pageIndex: anchor?.pageIndex ?? null,
        pageRelY: anchor?.pageRelY ?? 0.5,
        cursorOffsetX: scroller.clientWidth / 2,
        cursorOffsetY: scroller.clientHeight / 2,
        dxFromCenter: 0,
        prevScale: zoomScaleRef.current,
        resetHorizontal: true,
      };
    }
    zoomScaleRef.current = 1;
    setZoomScale(1);
  }, [zoomResetNonce, fitMode, scrollerRef, getPageSpan]);

  // Restore cursor-anchored scroll position synchronously after zoom layout commits
  // and clear ResizeObserver height cache so aboveDelta doesn't corrupt scrollTop.
  useLayoutEffect(() => {
    clearObservedHeights();
    const zoomed = zoomScale > ZOOM_ACTIVE_EPSILON;
    const percent = zoomed ? Math.round(zoomScale * 100) : 100;
    if (percent !== lastZoomPercentRef.current) {
      lastZoomPercentRef.current = percent;
      latestZoomRef.current.onZoomPercentChange?.(percent);
    }

    const pending = pendingZoomAnchorRef.current;
    if (!pending) return;
    pendingZoomAnchorRef.current = null;

    const scroller = scrollerRef.current;
    if (!scroller) return;

    if (pending.pageIndex !== null) {
      const nextSpan = getPageSpan(pending.pageIndex);
      if (nextSpan) {
        const nextAnchorY = nextSpan.top + (nextSpan.bottom - nextSpan.top) * pending.pageRelY;
        writeScrollTop(nextAnchorY - pending.cursorOffsetY);
      }
    }

    if (pending.resetHorizontal || !zoomed) {
      scroller.scrollLeft = 0;
    } else {
      const contentEl = contentColumnRef.current;
      const newContentW = contentEl ? contentEl.scrollWidth : scroller.scrollWidth;
      const scaleRatio = zoomScale / Math.max(0.001, pending.prevScale);
      const maxScrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      const targetLeft = newContentW / 2 + pending.dxFromCenter * scaleRatio - pending.cursorOffsetX;
      scroller.scrollLeft = clamp(targetLeft, 0, maxScrollLeft);
    }
  }, [zoomScale, clearObservedHeights, getPageSpan, scrollerRef, writeScrollTop]);

  useEffect(() => {
    return () => {
      if (lastZoomPercentRef.current !== 100) {
        lastZoomPercentRef.current = 100;
        latestZoomRef.current.onZoomPercentChange?.(100);
      }
    };
  }, []);

  const minRender = Math.max(1, currentPage - Math.max(preloadBehind, 3));
  const maxRender = Math.min(pages.length, currentPage + Math.max(preloadAhead, 5));

  const viewportHeight =
    layoutMetrics.viewportHeight || (typeof window !== 'undefined' ? window.innerHeight : 800);
  const columnWidth = layoutMetrics.columnWidth;
  const fallbackHeight = Math.max(240, Math.round(viewportHeight * 0.6));

  const firstPageHeight =
    pages.length > 0
      ? computeVerticalPageHeight(dimensions[1], columnWidth, viewportHeight, fitMode, fallbackHeight) * zoomScale
      : 0;
  const lastPageHeight =
    pages.length > 0
      ? computeVerticalPageHeight(
          dimensions[pages.length],
          columnWidth,
          viewportHeight,
          fitMode,
          fallbackHeight
        ) * zoomScale
      : 0;

  const minEdgePad = gapless ? 0 : 12;
  const topSpacerHeight = computeVerticalEdgeSpacer(firstPageHeight, viewportHeight, minEdgePad);
  const bottomSpacerHeight = computeVerticalEdgeSpacer(lastPageHeight, viewportHeight, minEdgePad);

  const allowsHorizontalScroll = fitMode === 'height' || isZoomed;
  const widthProbeClass = fitMode === 'width' ? 'mx-auto max-w-[calc(56rem+2rem)] px-0 sm:px-4' : '';
  const contentColumnClass = isZoomed
    ? 'mx-auto flex w-max min-w-full flex-col items-center'
    : `mx-auto flex flex-col items-center ${
        fitMode === 'width' ? 'w-full max-w-[calc(56rem+2rem)] px-0 sm:px-4' : 'w-full'
      }`;

  const imgFitClass =
    fitMode === 'height'
      ? 'mx-auto block h-[var(--app-height)] w-auto max-w-none select-none'
      : fitMode === 'contain'
        ? isZoomed
          ? 'mx-auto block h-auto w-auto max-w-none max-h-none object-contain select-none'
          : 'mx-auto block h-auto max-h-[var(--app-height)] w-auto max-w-full object-contain select-none'
        : isZoomed
          ? 'mx-auto block h-auto max-w-none select-none'
          : 'mx-auto block h-auto w-full select-none';

  return (
    <div
      ref={scrollerRef}
      tabIndex={-1}
      {...scrollerHandlers}
      className={`h-full w-full overflow-y-auto bg-[#0c0d10] px-0 outline-none ${
        allowsHorizontalScroll ? 'overflow-x-auto' : 'overflow-x-hidden'
      } ${isZoomed ? 'cursor-grab' : ''}`}
      style={{
        touchAction: allowsHorizontalScroll ? 'pan-x pan-y pinch-zoom' : 'pan-y pinch-zoom',
        overflowAnchor: 'none',
      }}
    >
      <div aria-hidden="true" className={`pointer-events-none h-0 w-full shrink-0 overflow-hidden ${widthProbeClass}`}>
        <div ref={columnRef} className="h-0 w-full" />
      </div>

      <div ref={contentColumnRef} className={contentColumnClass}>
        <div
          ref={topSpacerRef}
          data-resize-key={0}
          aria-hidden="true"
          className="w-full shrink-0"
          style={{ height: `${topSpacerHeight}px` }}
        />

        <div className={`flex w-full flex-col items-center ${gapless ? 'gap-0' : 'gap-3'}`}>
          {pages.map((page) => {
          const shouldRenderImg = page.index >= minRender && page.index <= maxRender;
          const dim = dimensions[page.index];
          const isFailed = Boolean(failedPages[page.index]);
          const computedHeight =
            computeVerticalPageHeight(dim, columnWidth, viewportHeight, fitMode, fallbackHeight) * zoomScale;

          const isUnmounted = !shouldRenderImg;
          const isPendingFirstLoad = shouldRenderImg && !dim && !isFailed;
          const showPlaceholderBg = isUnmounted || isPendingFirstLoad || isFailed;

          const wrapperStyle = isUnmounted
            ? { height: `${Math.round(computedHeight)}px` }
            : isFailed
              ? { minHeight: 'calc(var(--app-height) * 0.32)' }
              : isPendingFirstLoad
                ? { minHeight: `${Math.round(fallbackHeight * zoomScale)}px` }
                : undefined;

          const containBox =
            fitMode === 'contain' ? computeVerticalContainBox(dim, columnWidth, viewportHeight) : null;

          const imgStyle =
            fitMode === 'contain'
              ? containBox
                ? {
                    width: `${containBox.width * zoomScale}px`,
                    height: `${containBox.height * zoomScale}px`,
                    ...(isZoomed ? { maxWidth: 'none', maxHeight: 'none' } : {}),
                  }
                : isZoomed && columnWidth > 0
                  ? {
                      maxWidth: `${columnWidth * zoomScale}px`,
                      maxHeight: `${viewportHeight * zoomScale}px`,
                    }
                  : undefined
              : fitMode === 'height'
                ? viewportHeight > 0
                  ? { height: `${viewportHeight * zoomScale}px` }
                  : undefined
                : isZoomed && columnWidth > 0
                  ? { width: `${columnWidth * zoomScale}px`, maxWidth: 'none' }
                  : undefined;

          const retryCount = retryCounts[page.index] ?? 0;

          return (
            <div
              key={page.url}
              data-page={page.index}
              data-resize-key={page.index}
              ref={registerPageRef(page.index)}
              style={wrapperStyle}
              className={`w-full ${
                showPlaceholderBg
                  ? 'flex items-center justify-center bg-[#14161b]'
                  : isZoomed
                    ? 'flex justify-center'
                    : allowsHorizontalScroll
                      ? 'block'
                      : 'flex items-center justify-center'
              }`}
            >
              {isFailed ? (
                <div
                  className="flex flex-col items-center gap-2.5 px-4 text-center"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-xs text-white/55">{t('reader.pageLoadFailed', { page: page.index })}</span>
                  <button
                    type="button"
                    onClick={() => handleRetryPage(page.index)}
                    className="rounded-full bg-white/15 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-white/25"
                  >
                    {t('common.retry')}
                  </button>
                </div>
              ) : shouldRenderImg ? (
                <img
                  key={`${page.url}:${retryCount}`}
                  src={page.url}
                  alt={t('common.pageLabel', { page: page.index })}
                  width={dim?.width}
                  height={dim?.height}
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  style={imgStyle}
                  onLoad={(ev) => {
                    const img = ev.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      onPageDimensions(page.index, {
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      });
                    }
                    handlePageImageLoaded();
                  }}
                  onError={() => {
                    setFailedPages((prev) => (prev[page.index] ? prev : { ...prev, [page.index]: true }));
                  }}
                  className={imgFitClass}
                />
              ) : (
                <span className="text-xs text-white/35">{t('common.pageLabel', { page: page.index })}</span>
              )}
            </div>
          );
        })}
        </div>

        <div
          aria-hidden="true"
          className="w-full shrink-0"
          style={{ height: `${bottomSpacerHeight}px` }}
        />
      </div>
    </div>
  );
}
