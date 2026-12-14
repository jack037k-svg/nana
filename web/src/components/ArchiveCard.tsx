import { memo } from 'react';
import { Info, Layers, Star } from 'lucide-react';
import type { Archive } from '@/api/types';
import { useI18n } from '@/i18n';
import { getProgressPercent, getReadStatus } from '@/lib/format';
import { ArchiveCoverTile } from './ArchiveCoverTile';
import { ArchiveThumbnail } from './ArchiveThumbnail';

interface ArchiveCardProps {
  archive: Archive;
  viewMode: 'grid' | 'list';
  isBookmarked?: boolean;
  onOpen: (archive: Archive) => void;
  onDetails: (archive: Archive) => void;
  onToggleBookmark?: (archive: Archive) => void;
  /** Settings preview: no click, hover lift, or details button (grid mode only). */
  preview?: boolean;
}

export const ArchiveCard = memo(function ArchiveCard({
  archive,
  viewMode,
  isBookmarked,
  onOpen,
  onDetails,
  onToggleBookmark,
  preview = false,
}: ArchiveCardProps) {
  const { t } = useI18n();

  if (viewMode === 'list') {
    const status = getReadStatus(archive);
    const pct = getProgressPercent(archive);
    return (
      <div
        onClick={() => onOpen(archive)}
        className="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-transparent bg-[var(--surface)] p-2.5 shadow-xs transition hover:border-[var(--border)] hover:shadow-sm"
      >
        <ArchiveThumbnail
          id={archive.id}
          title={archive.title}
          isTankoubon={archive.isTankoubon}
          className="h-24 w-[68px] shrink-0 rounded-xl"
        />

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--fg)]">{archive.title}</h3>
            <div className="flex shrink-0 items-center gap-1">
              {onToggleBookmark && !archive.isTankoubon && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleBookmark(archive);
                  }}
                  className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
                  aria-label={t('archive.favorite')}
                >
                  <Star className={`h-4 w-4 ${isBookmarked ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDetails(archive);
                }}
                className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
                aria-label={t('archive.showDetails')}
              >
                <Info className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            {archive.isTankoubon ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 font-medium text-[var(--accent)]">
                <Layers className="h-3 w-3" /> {t('archive.series')}
              </span>
            ) : (
              <span className="truncate">{archive.filename || archive.title}</span>
            )}
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--fg-muted)]">
              <strong className="text-[var(--fg)]">{archive.progress}</strong>/{archive.pageCount || '?'}
            </span>
            <div className="flex items-center gap-1.5">
              {status === 'new' && (
                <span className="rounded-full bg-[var(--badge-new)] px-2 py-0.5 text-[11px] font-semibold text-white">
                  {t('archive.new')}
                </span>
              )}
              {status === 'reading' && (
                <span className="rounded-full bg-[var(--badge-reading)] px-2 py-0.5 text-[11px] font-semibold text-white">
                  {t('archive.readingPct', { pct })}
                </span>
              )}
              {status === 'completed' && (
                <span className="rounded-full bg-[var(--surface-3)] px-2 py-0.5 text-[11px] font-semibold text-[var(--fg-muted)]">
                  {t('archive.completed')}
                </span>
              )}
              {archive.extension && (
                <span className="rounded-full bg-[var(--surface-3)] px-2 py-0.5 text-[11px] font-bold uppercase text-[var(--fg-muted)]">
                  {archive.extension}
                </span>
              )}
            </div>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div
              className="h-full rounded-full bg-[var(--fg-muted)] transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={preview ? undefined : () => onOpen(archive)}
      className={`group ${preview ? '' : 'cursor-pointer'}`}
    >
      <ArchiveCoverTile
        archive={archive}
        isBookmarked={isBookmarked}
        preview={preview}
        onDetails={onDetails}
      />
    </div>
  );
});
