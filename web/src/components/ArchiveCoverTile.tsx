import { BookMarked, Info, Layers } from 'lucide-react';
import type { Archive } from '@/api/types';
import { useI18n } from '@/i18n';
import { getProgressPercent, getReadStatus } from '@/lib/format';
import { ArchiveThumbnail } from './ArchiveThumbnail';

interface ArchiveCoverTileProps {
  archive: Archive;
  isBookmarked?: boolean;
  preview?: boolean;
  compact?: boolean;
  priority?: boolean;
  onDetails: (archive: Archive) => void;
  className?: string;
}

export function ArchiveCoverTile({
  archive,
  isBookmarked = false,
  preview = false,
  compact = false,
  priority = false,
  onDetails,
  className = '',
}: ArchiveCoverTileProps) {
  const { t } = useI18n();
  const status = getReadStatus(archive);
  const pct = getProgressPercent(archive);
  const showProgress = compact ? !archive.isTankoubon && archive.pageCount > 0 : true;

  return (
    <div
      className={`relative aspect-[2/3] overflow-hidden rounded-xl bg-[var(--surface-2)] sm:rounded-2xl ${
        compact ? 'shadow-xs' : 'shadow-sm'
      } ${
        preview
          ? ''
          : 'transition duration-200 group-hover:-translate-y-0.5 group-hover:shadow-md'
      } ${className}`}
    >
      <ArchiveThumbnail
        id={archive.id}
        title={archive.title}
        isTankoubon={archive.isTankoubon}
        priority={priority}
        className="h-full w-full"
      />

      {/* Top badges & details button */}
      <div
        className={`pointer-events-none absolute inset-x-1.5 top-1.5 flex items-start justify-between gap-1 ${
          compact ? '' : 'sm:inset-x-2 sm:top-2'
        }`}
      >
        <div className="flex min-w-0 flex-wrap gap-1">
          {archive.isTankoubon && (
            <span
              className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-indigo-600/92 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-white backdrop-blur-xs ${
                compact ? '' : 'sm:gap-1 sm:text-[11px]'
              }`}
            >
              <Layers className={`h-2.5 w-2.5 shrink-0 ${compact ? '' : 'sm:h-3 sm:w-3'}`} /> {t('archive.series')}
            </span>
          )}
          {!archive.isTankoubon && status === 'new' && (
            <span
              className={`shrink-0 whitespace-nowrap rounded-md bg-[var(--badge-new)]/92 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-white shadow-xs ${
                compact ? '' : 'sm:px-2 sm:text-[11px]'
              }`}
            >
              {t('archive.new')}
            </span>
          )}
          {!archive.isTankoubon && status === 'reading' && (
            <span
              className={`shrink-0 whitespace-nowrap rounded-md bg-[var(--badge-reading)]/92 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-white shadow-xs ${
                compact ? '' : 'sm:px-2 sm:text-[11px]'
              }`}
            >
              {t('archive.readingPct', { pct })}
            </span>
          )}
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
          {isBookmarked && (
            <span className="rounded-full bg-black/42 p-1 text-amber-400 backdrop-blur-xs sm:bg-black/55">
              <BookMarked className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
            </span>
          )}
          {!preview && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDetails(archive);
              }}
              className={`shrink-0 rounded-full bg-black/42 p-1 text-white/90 backdrop-blur-xs transition hover:bg-black/75 sm:bg-black/50 sm:text-white sm:opacity-0 sm:group-hover:opacity-100 ${
                compact ? '' : 'sm:p-1.5'
              }`}
              aria-label={t('archive.showDetails')}
            >
              <Info className={`h-3 w-3 ${compact ? '' : 'sm:h-3.5 sm:w-3.5'}`} />
            </button>
          )}
        </div>
      </div>

      {/* Bottom gradient title + progress line */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pb-1.5 pt-5 text-white ${
          compact ? 'sm:px-2 sm:pt-8' : 'sm:px-2.5 sm:pb-2 sm:pt-8'
        }`}
      >
        <p
          className={`line-clamp-2 text-[11px] font-semibold leading-tight drop-shadow-xs ${
            compact ? 'sm:text-xs sm:leading-snug' : 'sm:text-[13px] sm:leading-snug'
          }`}
        >
          {archive.title}
        </p>
        {showProgress && (
          <div className={`mt-1 flex items-center gap-1.5 ${compact ? '' : 'sm:mt-1.5 sm:gap-2'}`}>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              <div className="h-full rounded-full bg-white transition-all" style={{ width: `${pct}%` }} />
            </div>
            {archive.pageCount > 0 && (
              <span className="text-[9.5px] font-medium text-white/85 sm:text-[10px]">
                {archive.progress}/{archive.pageCount}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
