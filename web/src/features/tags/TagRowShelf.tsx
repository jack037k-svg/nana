import { BookOpen, Eye, EyeOff } from 'lucide-react';
import type { Archive, TagStat } from '@/api/types';
import { HorizontalArchiveShelf, SHELF_THUMB_WIDTH_CLASS } from '@/components/HorizontalArchiveShelf';
import { useI18n } from '@/i18n';
import { useSettings } from '@/stores/settings';
import { MAX_WORKS_PER_ROW, type DisplayTagItem } from './useTagBrowser';

export function TagRowShelf({
  item,
  works,
  totalCount,
  loading,
  onOpenTag,
  onOpenWork,
  onOpenDetails,
  onToggleVisibility,
}: {
  item: DisplayTagItem;
  works: Archive[];
  totalCount: number;
  loading: boolean;
  onOpenTag: () => void;
  onOpenWork: (archive: Archive) => void;
  onOpenDetails: (archive: Archive) => void;
  onToggleVisibility?: (stat: TagStat) => void;
}) {
  const { shelfThumbSize } = useSettings();
  const { t, formatCount } = useI18n();
  const { stat, displayLabel } = item;
  const shownWorks = works.slice(0, MAX_WORKS_PER_ROW);
  const emptyWidthClass = SHELF_THUMB_WIDTH_CLASS[shelfThumbSize];

  return (
    <HorizontalArchiveShelf
      title={displayLabel}
      badgeText={formatCount('book', totalCount)}
      archives={shownWorks}
      loading={loading}
      skeletonCount={Math.min(Math.max(totalCount, 2), 5)}
      totalCount={totalCount}
      onHeaderClick={onOpenTag}
      onViewAll={onOpenTag}
      headerAction={
        onToggleVisibility && stat.namespace !== 'date_added' ? (
          <button
            type="button"
            onClick={() => onToggleVisibility(stat)}
            title={stat.hidden ? t('tags.showTag') : t('tags.hideTag')}
            aria-label={stat.hidden ? t('tags.showTag') : t('tags.hideTag')}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)] transition hover:text-[var(--fg)]"
          >
            {stat.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        ) : undefined
      }
      onOpen={(arc) => onOpenWork(arc)}
      onDetails={onOpenDetails}
      emptySlot={
        <button
          type="button"
          onClick={onOpenTag}
          className={`flex aspect-[2/3] ${emptyWidthClass} shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] px-2.5 text-center text-[11px] font-semibold text-[var(--fg-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)] sm:rounded-2xl sm:px-3 sm:text-xs`}
        >
          <BookOpen className="h-5 w-5 opacity-50" />
          <span>{t('common.viewList')}</span>
        </button>
      }
    />
  );
}
