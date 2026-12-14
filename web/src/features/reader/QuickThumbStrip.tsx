import type { CSSProperties } from 'react';
import { api } from '@/api/client';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import { useThumbStripController } from './useThumbStripController';

interface QuickThumbStripProps {
  open: boolean;
  archiveId: string;
  pages: PageItem[];
  visiblePages: number[];
  currentPage: number;
  thumbBust: number;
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
  thumbBust,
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
    thumbBust,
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
  const scrubFillPct = totalPages > 1 ? ((displayedPage - 1) / (totalPages - 1)) * 100 : 0;

  return (
    <div
      ref={sheetRef}
      className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-3xl rounded-t-3xl border-t border-[var(--border)] bg-[var(--glass)] text-[var(--fg)] shadow-2xl backdrop-blur-md pb-safe-3"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="relative flex cursor-grab touch-none select-none items-center px-4 pb-2 pt-2.5 active:cursor-grabbing"
        {...headerDragHandlers}
      >
        <div className="pointer-events-none absolute left-1/2 top-2.5 h-1 w-10 -translate-x-1/2 rounded-full bg-[var(--fg-muted)]/35" />
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-extrabold">{t('reader.pageJump')}</span>
          <span className="inline-flex items-center rounded-full bg-[var(--accent)] px-2.5 py-1 text-[12px] font-extrabold leading-none text-white tabular-nums shadow-[0_2px_8px_rgba(234,88,12,0.35)]">
            {headerLabel}
          </span>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="thumb-strip-fade no-scrollbar flex snap-x snap-proximity cursor-grab gap-[9px] overflow-x-auto px-3.5 pb-1 pt-1.5 active:cursor-grabbing"
        {...scrollerHandlers}
        aria-label={t('reader.pageThumbnails')}
      >
        {pages.map((p) => {
          const inWindow = p.index >= thumbWin.start && p.index <= thumbWin.end;
          const active = previewPage != null ? p.index === previewPage : visiblePages.includes(p.index);
          const src = fallbackPages[p.index]
            ? p.url
            : api.thumbnailUrl(archiveId, { page: p.index, bust: thumbBust || undefined });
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
        <div className="px-4 pb-1 pt-1.5">
          <input
            type="range"
            min={1}
            max={totalPages}
            value={Math.min(Math.max(1, displayedPage), Math.max(1, totalPages))}
            style={{ '--fill': `${scrubFillPct}%` } as CSSProperties}
            dir={rtl ? 'rtl' : 'ltr'}
            onInput={handleScrubInput}
            onPointerUp={commitPreview}
            onBlur={commitPreview}
            onKeyUp={handleScrubKeyUp}
            className="reader-scrub w-full"
            aria-label={t('reader.scrubPage')}
          />
        </div>
      )}
    </div>
  );
}
