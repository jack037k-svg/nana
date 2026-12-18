import { BookOpen, Eye, EyeOff } from 'lucide-react';
import type { Archive, TagStat } from '@/api/types';
import { ArchiveThumbnail } from '@/components/ArchiveThumbnail';
import { useI18n } from '@/i18n';
import type { DisplayTagItem } from './useTagBrowser';

export function TagCoverCard({
  item,
  works,
  mosaic,
  loading,
  onClick,
  onToggleVisibility,
}: {
  item: DisplayTagItem;
  works: Archive[];
  mosaic: boolean;
  loading: boolean;
  onClick: () => void;
  onToggleVisibility?: (stat: TagStat) => void;
}) {
  const { t, formatCount } = useI18n();
  const { stat, displayLabel } = item;
  const mosaicItems = works.slice(0, 4);
  const useMosaicGrid = mosaic && mosaicItems.length >= 2;
  const lead = works[0];

  return (
    <div className="group relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[var(--surface-2)] text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md sm:rounded-2xl">
      <button
        type="button"
        onClick={onClick}
        className="absolute inset-0 h-full w-full text-left"
      >
      {loading && works.length === 0 ? (
        <div className="h-full w-full animate-pulse bg-[var(--surface-2)]" />
      ) : useMosaicGrid ? (
        <div
          className={`grid h-full w-full gap-[2px] bg-[var(--bg)] ${
            mosaicItems.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2'
          }`}
        >
          {mosaicItems.map((arc, idx) => (
            <ArchiveThumbnail
              key={arc.id}
              id={arc.id}
              title={arc.title}
              className={`h-full w-full ${mosaicItems.length === 3 && idx === 0 ? 'row-span-2' : ''}`}
            />
          ))}
        </div>
      ) : lead ? (
        <ArchiveThumbnail
          id={lead.id}
          title={lead.title}
          className="h-full w-full transition duration-300 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[var(--surface-2)] to-[var(--surface-3)] text-[var(--fg-muted)]">
          <BookOpen className="h-8 w-8 opacity-40" />
        </div>
      )}

      <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-xs sm:right-2 sm:top-2 sm:text-[11px]">
        {formatCount('book', stat.count)}
      </span>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2.5 pb-2 pt-8 text-white sm:px-3 sm:pb-2.5 sm:pt-10">
        <p className="line-clamp-2 text-xs font-bold leading-snug drop-shadow-xs sm:text-sm">{displayLabel}</p>
        {lead && (
          <p className="mt-0.5 truncate text-[10px] text-white/75 sm:text-[11px]">
            {t('tags.latestWork', { title: lead.title })}
          </p>
        )}
      </div>
      </button>
      {onToggleVisibility && stat.namespace !== 'date_added' && (
        <button
          type="button"
          onClick={() => onToggleVisibility(stat)}
          title={stat.hidden ? t('tags.showTag') : t('tags.hideTag')}
          aria-label={stat.hidden ? t('tags.showTag') : t('tags.hideTag')}
          className="absolute left-1.5 top-1.5 z-10 rounded-full bg-black/65 p-1.5 text-white backdrop-blur-xs sm:left-2 sm:top-2"
        >
          {stat.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
