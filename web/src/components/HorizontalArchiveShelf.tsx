import React, { memo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Archive } from '@/api/types';
import { useI18n } from '@/i18n';
import { useHorizontalDragScroll } from '@/hooks/useHorizontalDragScroll';
import { useSettings, type ShelfThumbSize } from '@/stores/settings';
import { ArchiveCoverTile } from './ArchiveCoverTile';

export const SHELF_THUMB_WIDTH_CLASS: Record<ShelfThumbSize, string> = {
  sm: 'w-[108px] sm:w-[160px]',
  md: 'w-[138px] sm:w-[196px]',
  lg: 'w-[172px] sm:w-[232px]',
};

/** Per-device width classes for previews that follow a tab rather than the viewport. */
export const SHELF_THUMB_WIDTH_CLASS_BY_DEVICE: Record<ShelfThumbSize, { mobile: string; desktop: string }> = {
  sm: { mobile: 'w-[108px]', desktop: 'w-[160px]' },
  md: { mobile: 'w-[138px]', desktop: 'w-[196px]' },
  lg: { mobile: 'w-[172px]', desktop: 'w-[232px]' },
};

export interface HorizontalArchiveShelfProps {
  title: string;
  icon?: React.ReactNode;
  badgeText?: string;
  archives: Archive[];
  loading?: boolean;
  skeletonCount?: number;
  totalCount?: number;
  onHeaderClick?: () => void;
  onViewAll?: () => void;
  viewAllLabel?: string;
  headerAction?: React.ReactNode;
  emptySlot?: React.ReactNode;
  onOpen: (archive: Archive, sourceList: Archive[]) => void;
  onDetails: (archive: Archive) => void;
  /** Overrides the viewport-based width class (used by settings previews that follow a tab). */
  widthClassOverride?: string;
  /** Settings preview: no click/keyboard handlers, scroll buttons, or details buttons. */
  preview?: boolean;
  /** Number of leading tiles to load eagerly with high fetch priority for LCP. */
  prioritizeFirst?: number;
  /** Defer layout/paint work for below-the-fold shelves via content-visibility: auto. */
  deferRender?: boolean;
}

export const HorizontalArchiveShelf = memo(function HorizontalArchiveShelf({
  title,
  icon,
  badgeText,
  archives,
  loading = false,
  skeletonCount = 6,
  totalCount,
  onHeaderClick,
  onViewAll,
  viewAllLabel,
  headerAction,
  emptySlot,
  onOpen,
  onDetails,
  widthClassOverride,
  preview = false,
  prioritizeFirst = 0,
  deferRender = false,
}: HorizontalArchiveShelfProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const { handlers: dragHandlers } = useHorizontalDragScroll(scrollerRef);
  const { shelfThumbSize } = useSettings();
  const { t } = useI18n();
  const resolvedViewAllLabel = viewAllLabel ?? t('common.viewAllArrow');

  const widthClass = widthClassOverride ?? SHELF_THUMB_WIDTH_CLASS[shelfThumbSize];
  const remaining = totalCount !== undefined ? Math.max(0, totalCount - archives.length) : 0;

  const scrollBy = (dx: number) => {
    scrollerRef.current?.scrollBy({ left: dx, behavior: 'smooth' });
  };

  const headingContent = (
    <>
      {icon && <span className="shrink-0 text-[var(--accent)]">{icon}</span>}
      <h2 className="truncate text-[13.5px] font-bold text-[var(--fg)] group-hover:text-[var(--accent)] sm:text-[15px]">
        {title}
      </h2>
      {badgeText && (
        <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--fg-muted)] sm:px-2.5 sm:text-xs">
          {badgeText}
        </span>
      )}
    </>
  );

  return (
    <section
      style={
        deferRender && !preview
          ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 210px' }
          : undefined
      }
      className={
        preview
          ? ''
          : '-mx-4 sm:mx-0 sm:rounded-3xl sm:border sm:border-[var(--border)] sm:bg-[var(--surface)] sm:p-4 sm:shadow-xs'
      }
    >
      <div
        className={`mb-1.5 flex min-h-6 items-center justify-between gap-2 sm:mb-2 sm:min-h-7 ${
          preview ? '' : 'px-4 sm:px-0'
        }`}
      >
        {onHeaderClick ? (
          <button
            type="button"
            onClick={onHeaderClick}
            className="group flex min-w-0 items-center gap-1.5 text-left sm:gap-2"
          >
            {headingContent}
          </button>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">{headingContent}</div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          {headerAction}
          {!preview && (
            <>
              <button
                type="button"
                onClick={() => scrollBy(-360)}
                className="hidden h-7 w-7 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)] transition hover:text-[var(--fg)] sm:inline-flex"
                aria-label={t('shelf.scrollLeft')}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollBy(360)}
                className="hidden h-7 w-7 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)] transition hover:text-[var(--fg)] sm:inline-flex"
                aria-label={t('shelf.scrollRight')}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )}
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="rounded-full px-1.5 py-0.5 text-[11.5px] font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)] sm:ml-1 sm:px-2.5 sm:py-1 sm:text-xs"
            >
              {resolvedViewAllLabel}
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollerRef}
        {...dragHandlers}
        className={`no-scrollbar flex snap-x snap-mandatory cursor-grab select-none overflow-x-auto py-1 active:cursor-grabbing sm:snap-proximity ${
          preview
            ? 'mx-0 gap-2 px-0.5 scroll-px-0.5 sm:gap-3'
            : 'gap-2 px-4 scroll-px-4 sm:gap-3 sm:px-0.5 sm:scroll-px-0.5 sm:py-1.5'
        }`}
      >
        {loading && archives.length === 0 ? (
          Array.from({ length: skeletonCount }).map((_, idx) => (
            <div
              key={idx}
              className={`aspect-[2/3] ${widthClass} shrink-0 snap-start animate-pulse rounded-xl bg-[var(--surface-2)] sm:rounded-2xl`}
            />
          ))
        ) : archives.length === 0 ? (
          emptySlot ?? null
        ) : (
          archives.map((arc, idx) => (
            <div
              key={arc.id}
              {...(preview
                ? {}
                : {
                    role: 'button',
                    tabIndex: 0,
                    onClick: () => onOpen(arc, archives),
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpen(arc, archives);
                      }
                    },
                    onContextMenu: (e: React.MouseEvent) => {
                      e.preventDefault();
                      onDetails(arc);
                    },
                  })}
              className={`group ${widthClass} shrink-0 snap-start ${preview ? '' : 'cursor-pointer'}`}
            >
              <ArchiveCoverTile
                archive={arc}
                preview={preview}
                compact
                priority={idx < prioritizeFirst}
                onDetails={onDetails}
              />
            </div>
          ))
        )}

        {!loading && archives.length > 0 && onViewAll && remaining > 0 && (
          <button
            type="button"
            onClick={onViewAll}
            className={`flex aspect-[2/3] ${widthClass} shrink-0 snap-start flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] px-2.5 text-center transition hover:border-[var(--accent)] hover:text-[var(--accent)] sm:rounded-2xl sm:px-3`}
          >
            <span className="text-base font-bold sm:text-lg">+{remaining}</span>
            <span className="text-[11px] font-semibold sm:text-xs">{t('common.viewAll')}</span>
          </button>
        )}
      </div>
    </section>
  );
});
