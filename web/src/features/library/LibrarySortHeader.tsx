import { ArrowDown, ArrowUp, BookOpen, BookmarkPlus, ChevronDown, LayoutGrid, List, RefreshCw } from 'lucide-react';
import { useI18n, type MessageKey } from '@/i18n';
import { updateSettings, useSettings, type LibrarySortBy } from '@/stores/settings';
import type { LibraryFilterState } from './useLibrarySearch';

const SORT_OPTIONS: { value: LibrarySortBy; labelKey: MessageKey }[] = [
  { value: 'random', labelKey: 'sort.random' },
  { value: 'title', labelKey: 'sort.title' },
  { value: 'lastread', labelKey: 'sort.lastread' },
  { value: 'date_added', labelKey: 'sort.dateAdded' },
  { value: 'artist', labelKey: 'sort.artist' },
];

interface LibrarySortHeaderProps {
  heading: string;
  countLabel?: string;
  filterState: LibraryFilterState;
  isRandomSort: boolean;
  isRefetching: boolean;
  showFavoritedSort?: boolean;
  hideSort?: boolean;
  onChangeFilter: (patch: Partial<LibraryFilterState>) => void;
  onRerollRandom: () => void;
  onPinToHome?: () => void;
}

export function LibrarySortHeader({
  heading,
  countLabel,
  filterState,
  isRandomSort,
  isRefetching,
  showFavoritedSort = false,
  hideSort = false,
  onChangeFilter,
  onRerollRandom,
  onPinToHome,
}: LibrarySortHeaderProps) {
  const settings = useSettings();
  const { t } = useI18n();
  const sortOptions = showFavoritedSort
    ? [{ value: 'favorited' as const, labelKey: 'sort.favorited' as const }, ...SORT_OPTIONS]
    : SORT_OPTIONS;

  return (
    <div className="mb-2.5 flex items-center justify-between gap-2 sm:mb-3 sm:px-0.5">
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
        <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" />
        <h2 className="truncate text-sm font-bold text-[var(--fg)] sm:text-[15px]">{heading}</h2>
        {countLabel && (
          <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--fg-muted)] sm:px-2.5 sm:text-xs">
            {countLabel}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {onPinToHome && (
          <button
            type="button"
            onClick={onPinToHome}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/45 bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20 sm:px-3 sm:py-1.5"
            title={t('homeEditor.pinAsShelf')}
            aria-label={t('homeEditor.pinAsShelf')}
          >
            <BookmarkPlus className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{t('homeEditor.pinAsShelf')}</span>
          </button>
        )}

        {!hideSort && (
          <div
            className="inline-flex shrink-0 items-center overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface-2)]"
            role="group"
            aria-label={t('sort.groupLabel')}
          >
            <div className="relative flex items-center">
              <select
                value={filterState.sortby}
                onChange={(e) => onChangeFilter({ sortby: e.target.value as LibrarySortBy })}
                aria-label={t('sort.criteriaLabel')}
                className="cursor-pointer appearance-none bg-transparent py-1 pl-2.5 pr-6 text-xs font-semibold text-[var(--fg)] focus:outline-none sm:py-1.5 sm:pl-3 sm:pr-7"
              >
                {sortOptions.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-[var(--surface)] text-[var(--fg)]">
                    {t(opt.labelKey)}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            </div>

            {isRandomSort ? (
              <button
                type="button"
                onClick={onRerollRandom}
                disabled={isRefetching}
                title={t('sort.rerollRandom')}
                aria-label={t('sort.rerollRandom')}
                className="inline-flex items-center justify-center border-l border-[var(--border)] px-2.5 py-1 text-[var(--fg)] transition hover:bg-[var(--surface-3)] disabled:opacity-50 sm:py-1.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefetching ? 'animate-spin' : ''}`} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onChangeFilter({ order: filterState.order === 'asc' ? 'desc' : 'asc' })}
                title={filterState.order === 'asc' ? t('sort.ascTitle') : t('sort.descTitle')}
                aria-label={filterState.order === 'asc' ? t('sort.ascAria') : t('sort.descAria')}
                className="inline-flex items-center justify-center border-l border-[var(--border)] px-2.5 py-1 text-[var(--fg)] transition hover:bg-[var(--surface-3)] sm:py-1.5"
              >
                {filterState.order === 'asc' ? (
                  <ArrowUp className="h-3.5 w-3.5" />
                ) : (
                  <ArrowDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => updateSettings({ viewMode: settings.viewMode === 'grid' ? 'list' : 'grid' })}
          className="inline-flex items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] p-1.5 text-[var(--fg)] transition hover:bg-[var(--surface-3)] sm:p-2"
          title={settings.viewMode === 'grid' ? t('sort.switchToList') : t('sort.switchToGrid')}
          aria-label={t('sort.switchViewAria')}
        >
          {settings.viewMode === 'grid' ? (
            <LayoutGrid className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          ) : (
            <List className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          )}
        </button>
      </div>
    </div>
  );
}
