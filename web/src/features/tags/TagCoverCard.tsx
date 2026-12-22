import { memo } from 'react';
import { BookOpen } from 'lucide-react';
import type { Archive } from '@/api/types';
import { ArchiveThumbnail } from '@/components/ArchiveThumbnail';
import { getNamespaceColorClass } from '@/components/TagChip';
import { useI18n } from '@/i18n';
import type { DisplayTagItem } from './useTagBrowser';

export const TagCoverCard = memo(function TagCoverCard({
  item,
  works,
  loading,
  showNamespaceDot = false,
  onClick,
}: {
  item: DisplayTagItem;
  works: Archive[];
  loading: boolean;
  showNamespaceDot?: boolean;
  onClick: () => void;
}) {
  const { t, formatCount } = useI18n();
  const { stat, displayLabel } = item;
  const lead = works[0];
  const nsClass = getNamespaceColorClass(stat.namespace);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[var(--surface-2)] text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98]"
    >
      {loading && works.length === 0 ? (
        <div className="h-full w-full animate-pulse bg-[var(--surface-2)]" />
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

      {showNamespaceDot && (
        <span className={`${nsClass} pointer-events-none absolute left-2 top-2 flex`}>
          <span className="tag-chip-dot h-2.5 w-2.5 rounded-full ring-2 ring-black/40" />
        </span>
      )}

      <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white backdrop-blur-xs">
        {formatCount('book', stat.count)}
      </span>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2.5 pb-2.5 pt-9 text-white sm:px-3 sm:pt-10">
        <p className="line-clamp-2 text-xs font-bold leading-snug drop-shadow-xs sm:text-sm">
          {displayLabel}
        </p>
        {lead && (
          <p className="mt-0.5 truncate text-[11px] text-white/75">
            {t('tags.latestWork', { title: lead.title })}
          </p>
        )}
      </div>
    </button>
  );
});
