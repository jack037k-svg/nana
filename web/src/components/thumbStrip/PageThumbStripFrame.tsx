import type React from 'react';
import { api } from '@/api/client';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import { PageScrubBar } from './PageScrubBar';
import {
  THUMB_ITEM_WIDTH,
  THUMB_PITCH,
  thumbSlotIndex,
  thumbTrackWidth,
} from './thumbWindow';
import { useThumbStripController } from './useThumbStripController';

export interface PageThumbStripFrameProps {
  open: boolean;
  archiveId: string;
  pages: readonly PageItem[];
  currentPage: number;
  isPageActive: (pageIndex: number, previewPage: number | null) => boolean;
  rtl: boolean;
  zIndexClass?: string;
  positionClass?: 'fixed' | 'absolute';
  showBackdrop?: boolean;
  renderHeader: (state: {
    previewPage: number | null;
    displayedPage: number;
    totalPages: number;
  }) => React.ReactNode;
  emptyState?: React.ReactNode;
  onSelectPage: (page: number) => void;
  onScrubCommit: (page: number) => void;
  onClose: () => void;
}

export function PageThumbStripFrame({
  open,
  archiveId,
  pages,
  currentPage,
  isPageActive,
  rtl,
  zIndexClass = 'z-40',
  positionClass = 'fixed',
  showBackdrop = false,
  renderHeader,
  emptyState,
  onSelectPage,
  onScrubCommit,
  onClose,
}: PageThumbStripFrameProps) {
  const { t } = useI18n();
  const totalPages = pages.length;

  const {
    scrollerRef,
    sheetRef,
    thumbWin,
    previewPage,
    fallbackPages,
    markFallback,
    handleSelectThumb,
    commitPreview,
    handleScrubInput,
    handleScrubKeyUp,
    headerDragHandlers,
    scrollerHandlers,
  } = useThumbStripController({
    open,
    archiveId,
    totalPages,
    currentPage,
    rtl,
    onSelectPage,
    onScrubCommit,
    onClose,
  });

  if (!open) return null;

  const displayedPage = previewPage ?? currentPage;
  const windowPages =
    totalPages > 0 && thumbWin.end >= thumbWin.start
      ? pages.slice(Math.max(0, thumbWin.start - 1), thumbWin.end)
      : [];
  const visiblePages = rtl ? [...windowPages].reverse() : windowPages;

  return (
    <>
      {showBackdrop && (
        <div
          className={`${positionClass} inset-0 ${zIndexClass} bg-black/15`}
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <div
        className={`${positionClass} inset-x-0 bottom-0 ${zIndexClass} mx-auto max-w-xl px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          ref={sheetRef}
          className="reader-float-btn space-y-2 rounded-[28px] px-3 pb-2.5 pt-2.5"
        >
          <div
            className="relative flex cursor-grab touch-none select-none items-center justify-between gap-2 px-1 pb-0.5 pt-1 active:cursor-grabbing"
            {...headerDragHandlers}
          >
            <div className="pointer-events-none absolute left-1/2 top-0.5 h-1 w-10 -translate-x-1/2 rounded-full bg-[var(--fg-muted)]/35" />
            {renderHeader({ previewPage, displayedPage, totalPages })}
          </div>

          {pages.length === 0 && emptyState ? (
            <div className="flex h-[99px] items-center justify-center px-2 text-xs text-[var(--fg-muted)]">
              {emptyState}
            </div>
          ) : (
            <div
              ref={scrollerRef}
              className="thumb-strip-fade no-scrollbar flex snap-x snap-proximity cursor-grab overflow-x-auto px-0.5 pb-1 pt-1 active:cursor-grabbing"
              {...scrollerHandlers}
              aria-label={t('reader.pageThumbnails')}
            >
              <div
                className="relative h-[99px] shrink-0"
                style={{ width: thumbTrackWidth(totalPages) }}
              >
                {visiblePages.map((p) => {
                  const slot = thumbSlotIndex(p.index, totalPages, rtl);
                  const active = isPageActive(p.index, previewPage);
                  const src = fallbackPages[p.index]
                    ? p.url
                    : api.thumbnailUrl(archiveId, { page: p.index });
                  return (
                    <button
                      key={p.index}
                      type="button"
                      data-page={p.index}
                      onClick={() => handleSelectThumb(p.index)}
                      aria-label={`${p.index}`}
                      aria-pressed={active}
                      style={{ left: slot * THUMB_PITCH, width: THUMB_ITEM_WIDTH }}
                      className={`absolute top-0 h-[99px] snap-center overflow-hidden rounded-xl border-2 bg-[var(--surface-2)] transition ${
                        active
                          ? 'border-[var(--accent)] shadow-[0_0_0_3px_rgba(234,88,12,0.35)]'
                          : 'border-transparent hover:border-[var(--fg-muted)]/40'
                      }`}
                    >
                      <img
                        src={src}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        onError={() => markFallback(p.index)}
                        className="h-full w-full object-cover"
                      />
                      <span
                        className={`absolute bottom-1.5 left-1/2 flex min-w-6 -translate-x-1/2 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums shadow-xs backdrop-blur-xs ${
                          active ? 'bg-[var(--accent)] text-white' : 'bg-black/60 text-white'
                        }`}
                      >
                        {p.index}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {totalPages > 1 && (
            <div className="px-1">
              <PageScrubBar
                archiveId={archiveId}
                pages={pages}
                value={displayedPage}
                totalPages={totalPages}
                rtl={rtl}
                showThumbBubble={false}
                alignBottom={false}
                onChange={(page) =>
                  handleScrubInput({
                    currentTarget: { value: String(page) },
                  } as React.FormEvent<HTMLInputElement>)
                }
                onScrubEnd={commitPreview}
                onKeyUp={handleScrubKeyUp}
                ariaLabel={t('reader.scrubPage')}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
