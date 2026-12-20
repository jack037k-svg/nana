import type React from 'react';
import { api } from '@/api/client';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import { ReaderScrubBar } from './ReaderScrubBar';
import { useThumbStripController } from './useThumbStripController';

interface QuickThumbStripProps {
  open: boolean;
  archiveId: string;
  pages: PageItem[];
  visiblePages: number[];
  currentPage: number;
  rtl: boolean;
  onSelectPage: (page: number) => void;
  onScrubCommit: (page: number) => void;
  onClose: () => void;
}

export function QuickThumbStrip({
  open,
  archiveId,
  pages,
  visiblePages,
  currentPage,
  rtl,
  onSelectPage,
  onScrubCommit,
  onClose,
}: QuickThumbStripProps) {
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
    onSelectPage,
    onScrubCommit,
    onClose,
  });

  if (!open) return null;

  const displayedPage = previewPage ?? currentPage;
  const headerLabel =
    previewPage != null
      ? `${previewPage} / ${totalPages || '?'}`
      : `${visiblePages.length === 2 ? `${visiblePages[0]}–${visiblePages[1]}` : `${currentPage}`} / ${totalPages || '?'}`;

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-xl px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        ref={sheetRef}
        className="reader-float-btn space-y-2 rounded-[28px] px-3 pb-2.5 pt-2.5"
      >
        <div
          className="relative flex cursor-grab touch-none select-none items-center px-1 pb-0.5 pt-1 active:cursor-grabbing"
          {...headerDragHandlers}
        >
          <div className="pointer-events-none absolute left-1/2 top-0.5 h-1 w-10 -translate-x-1/2 rounded-full bg-[var(--fg-muted)]/35" />
          <div className="flex items-center gap-2 pt-2">
            <span className="text-[12px] font-extrabold">{t('reader.pageJump')}</span>
            <span className="inline-flex items-center rounded-full bg-[var(--accent)] px-2.5 py-1 text-[12px] font-extrabold leading-none text-white tabular-nums shadow-[0_2px_8px_rgba(234,88,12,0.35)]">
              {headerLabel}
            </span>
          </div>
        </div>

        <div
          ref={scrollerRef}
          className="thumb-strip-fade no-scrollbar flex snap-x snap-proximity cursor-grab gap-[9px] overflow-x-auto px-0.5 pb-1 pt-1 active:cursor-grabbing"
          {...scrollerHandlers}
          aria-label={t('reader.pageThumbnails')}
        >
          {pages.map((p) => {
            const inWindow = p.index >= thumbWin.start && p.index <= thumbWin.end;
            const active = previewPage != null ? p.index === previewPage : visiblePages.includes(p.index);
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
                className={`relative h-[99px] w-[66px] shrink-0 snap-center overflow-hidden rounded-xl border-2 bg-[var(--surface-2)] transition ${
                  active
                    ? 'border-[var(--accent)] shadow-[0_0_0_3px_rgba(234,88,12,0.35)]'
                    : 'border-transparent hover:border-[var(--fg-muted)]/40'
                }`}
              >
                {inWindow ? (
                  <img
                    src={src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onError={() => markFallback(p.index)}
                    className="h-full w-full object-cover"
                  />
                ) : null}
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

        {totalPages > 1 && (
          <div className="px-1">
            <ReaderScrubBar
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
  );
}
