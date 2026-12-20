import { useMemo, useState } from 'react';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import type { FitMode, VerticalTapDirection } from '@/stores/settings';
import {
  computeVerticalContainBox,
  computeVerticalEdgeSpacer,
  computeVerticalPageHeight,
  type PageDimensions,
} from './engine';
import { useVerticalScrollController } from './useVerticalScrollController';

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
}: VerticalReaderProps) {
  const { t } = useI18n();
  const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});
  const [retryCounts, setRetryCounts] = useState<Record<number, number>>({});
  const dimensionsVersion = useMemo(() => Object.keys(dimensions).length, [dimensions]);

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
    autoScrollActive,
    autoScrollSpeed,
    onPageChange,
    onToggleHud,
    onReachStart,
    onReachEnd,
    onInteractionChange,
  });

  const minRender = Math.max(1, currentPage - Math.max(preloadBehind, 3));
  const maxRender = Math.min(pages.length, currentPage + Math.max(preloadAhead, 5));

  const viewportHeight =
    layoutMetrics.viewportHeight || (typeof window !== 'undefined' ? window.innerHeight : 800);
  const columnWidth = layoutMetrics.columnWidth;
  const fallbackHeight = Math.max(240, Math.round(viewportHeight * 0.6));

  const firstPageHeight =
    pages.length > 0
      ? computeVerticalPageHeight(dimensions[1], columnWidth, viewportHeight, fitMode, fallbackHeight)
      : 0;
  const lastPageHeight =
    pages.length > 0
      ? computeVerticalPageHeight(
          dimensions[pages.length],
          columnWidth,
          viewportHeight,
          fitMode,
          fallbackHeight
        )
      : 0;

  const minEdgePad = gapless ? 0 : 12;
  const topSpacerHeight = computeVerticalEdgeSpacer(firstPageHeight, viewportHeight, minEdgePad);
  const bottomSpacerHeight = computeVerticalEdgeSpacer(lastPageHeight, viewportHeight, minEdgePad);

  const allowsHorizontalScroll = fitMode === 'height';
  const maxWidthClass = fitMode === 'width' ? 'w-full max-w-4xl' : 'w-full';
  const scrollerPaddingClass = fitMode === 'width' ? 'px-0 sm:px-4' : 'px-0';

  const imgFitClass =
    fitMode === 'height'
      ? 'mx-auto block h-[var(--app-height)] w-auto max-w-none select-none'
      : fitMode === 'contain'
        ? 'mx-auto block h-auto max-h-[var(--app-height)] w-auto max-w-full object-contain select-none'
        : 'mx-auto block h-auto w-full select-none';

  return (
    <div
      ref={scrollerRef}
      tabIndex={-1}
      {...scrollerHandlers}
      className={`h-full w-full overflow-y-auto bg-[#0c0d10] outline-none ${scrollerPaddingClass} ${
        allowsHorizontalScroll ? 'overflow-x-auto' : 'overflow-x-hidden'
      }`}
      style={{
        touchAction: allowsHorizontalScroll ? 'pan-x pan-y pinch-zoom' : 'pan-y pinch-zoom',
        overflowAnchor: 'none',
      }}
    >
      <div ref={columnRef} className={`mx-auto flex flex-col items-center ${maxWidthClass}`}>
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
          const computedHeight = computeVerticalPageHeight(
            dim,
            columnWidth,
            viewportHeight,
            fitMode,
            fallbackHeight
          );

          const isUnmounted = !shouldRenderImg;
          const isPendingFirstLoad = shouldRenderImg && !dim && !isFailed;
          const showPlaceholderBg = isUnmounted || isPendingFirstLoad || isFailed;

          const wrapperStyle = isUnmounted
            ? { height: `${Math.round(computedHeight)}px` }
            : isFailed
              ? { minHeight: 'calc(var(--app-height) * 0.32)' }
              : isPendingFirstLoad
                ? { minHeight: `${fallbackHeight}px` }
                : undefined;

          const containBox =
            fitMode === 'contain' ? computeVerticalContainBox(dim, columnWidth, viewportHeight) : null;

          const imgStyle = containBox
            ? { width: `${containBox.width}px`, height: `${containBox.height}px` }
            : fitMode === 'height' && viewportHeight > 0
              ? { height: `${viewportHeight}px` }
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
