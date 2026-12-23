import { useLayoutEffect, useRef } from 'react';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import type { FitMode, ReadingMode } from '@/stores/settings';
import { isRTLMode, isSpreadMode, type PageDimensions } from './engine';
import { useViewportGestures } from './useViewportGestures';

interface ReaderViewportProps {
  pages: PageItem[];
  prevSpread: number[] | null;
  currentSpread: number[];
  nextSpread: number[] | null;
  mode: ReadingMode;
  fitMode: FitMode;
  tapTurnEnabled: boolean;
  onNext: () => void;
  onPrev: () => void;
  onToggleHud: () => void;
  onInteractionChange?: (active: boolean) => void;
  onPageDimensions: (pageNumber: number, dim: PageDimensions) => void;
  zoomDisabled?: boolean;
  zoomResetNonce?: number;
  onZoomPercentChange?: (percent: number) => void;
}

export function ReaderViewport({
  pages,
  prevSpread,
  currentSpread,
  nextSpread,
  mode,
  fitMode,
  tapTurnEnabled,
  onNext,
  onPrev,
  onToggleHud,
  onInteractionChange,
  onPageDimensions,
  zoomDisabled,
  zoomResetNonce,
  onZoomPercentChange,
}: ReaderViewportProps) {
  const { t } = useI18n();
  const rtl = isRTLMode(mode);
  const spread = isSpreadMode(mode);
  const spreadKey = currentSpread.join('-');
  const centerSlotRef = useRef<HTMLDivElement>(null);

  const leftSlotSpread = rtl ? nextSpread : prevSpread;
  const rightSlotSpread = rtl ? prevSpread : nextSpread;

  const { containerRef, trackRef, centerStageRef, pointerHandlers } = useViewportGestures({
    centerSlotRef,
    spreadKey,
    mode,
    fitMode,
    rtl,
    tapTurnEnabled,
    leftHasTarget: Boolean(leftSlotSpread && leftSlotSpread.length > 0),
    rightHasTarget: Boolean(rightSlotSpread && rightSlotSpread.length > 0),
    onNext,
    onPrev,
    onToggleHud,
    onInteractionChange,
    zoomDisabled,
    zoomResetNonce,
    onZoomPercentChange,
  });

  useLayoutEffect(() => {
    const slot = centerSlotRef.current;
    if (!slot) return;
    slot.scrollTop = 0;
    slot.scrollLeft = 0;
  }, [spreadKey, mode, fitMode]);

  const renderSpreadItems = (spreadPages: number[] | null, reportDims: boolean) => {
    if (!spreadPages || spreadPages.length === 0) return null;
    const items = spreadPages
      .map((num) => pages[num - 1])
      .filter((p): p is PageItem => Boolean(p));

    const imageFitClass =
      fitMode === 'contain'
        ? spread && items.length === 2
          ? 'max-h-[var(--app-height)] max-w-[50%] object-contain'
          : 'max-h-[var(--app-height)] max-w-full object-contain'
        : fitMode === 'width'
          ? spread && items.length === 2
            ? 'w-1/2 h-auto object-contain'
            : 'w-full h-auto object-contain'
          : 'h-full w-auto max-w-none shrink-0 object-contain';

    const spreadRowSizeClass =
      fitMode === 'width' ? 'w-full' : fitMode === 'height' ? 'h-full' : '';

    return (
      <div
        className={`flex items-center justify-center ${spreadRowSizeClass} ${
          rtl && items.length === 2 ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        {items.map((page) => (
          <img
            key={page.url}
            src={page.url}
            alt={t('common.pageLabel', { page: page.index })}
            draggable={false}
            decoding="async"
            onLoad={(ev) => {
              if (!reportDims) return;
              const img = ev.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                onPageDimensions(page.index, {
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                });
              }
            }}
            className={`block select-none ${imageFitClass}`}
          />
        ))}
      </div>
    );
  };

  const centerSlotClass =
    fitMode === 'contain'
      ? 'items-center justify-center overflow-hidden'
      : fitMode === 'width'
        ? 'overflow-y-auto overflow-x-hidden'
        : 'overflow-x-auto overflow-y-hidden';
  const centerStageClass =
    fitMode === 'contain'
      ? 'flex items-center justify-center will-change-transform'
      : fitMode === 'width'
        ? 'my-auto flex w-full shrink-0 items-center justify-center will-change-transform'
        : 'mx-auto flex h-full shrink-0 items-center justify-center will-change-transform';

  const touchActionClass =
    fitMode === 'width'
      ? 'touch-pan-y touch-pinch-zoom'
      : fitMode === 'height'
        ? 'touch-pan-x touch-pinch-zoom'
        : 'touch-none';

  return (
    <div
      ref={containerRef}
      {...pointerHandlers}
      className={`relative h-full w-full select-none overflow-hidden bg-[#0c0d10] ${touchActionClass}`}
    >
      <div ref={trackRef} className="relative h-full w-full will-change-transform">
        {leftSlotSpread && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
            style={{ transform: 'translate3d(-100%, 0, 0)' }}
          >
            {renderSpreadItems(leftSlotSpread, true)}
          </div>
        )}

        <div ref={centerSlotRef} className={`absolute inset-0 flex ${centerSlotClass}`}>
          <div ref={centerStageRef} className={centerStageClass}>
            {renderSpreadItems(currentSpread, true)}
          </div>
        </div>

        {rightSlotSpread && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
            style={{ transform: 'translate3d(100%, 0, 0)' }}
          >
            {renderSpreadItems(rightSlotSpread, true)}
          </div>
        )}
      </div>
    </div>
  );
}
