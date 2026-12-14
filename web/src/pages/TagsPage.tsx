import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { Image as ImageIcon, LayoutGrid, LoaderCircle, RefreshCw, Rows3, Search, X } from 'lucide-react';
import type { Archive, TagStat } from '@/api/types';
import { AppShell } from '@/components/AppShell';
import { TagAllDirectory } from '@/features/tags/TagAllDirectory';
import { TagCoverCard } from '@/features/tags/TagCoverCard';
import { TagRowShelf } from '@/features/tags/TagRowShelf';
import { useTagBrowser, VIEW_MODE_CYCLE } from '@/features/tags/useTagBrowser';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useI18n, type MessageKey } from '@/i18n';
import { formatTagQuery, namespaceLabel } from '@/lib/tags';
import { recordTagInteraction } from '@/stores/frequentTags';
import { useOverlays } from '@/stores/overlays';
import { setReadingQueueFromArchives } from '@/stores/readingQueue';
import type { TagSortBy, TagViewMode } from '@/stores/settings';

const VIEW_MODE_META: Record<TagViewMode, { labelKey: MessageKey; icon: typeof ImageIcon }> = {
  single: { labelKey: 'tags.viewSingle', icon: ImageIcon },
  mosaic: { labelKey: 'tags.viewMosaic', icon: LayoutGrid },
  rows: { labelKey: 'tags.viewRows', icon: Rows3 },
};

const SORT_TABS: readonly [TagSortBy, MessageKey][] = [
  ['count', 'tags.sortCount'],
  ['name', 'tags.sortName'],
  ['random', 'tags.sortRandom'],
];

export function TagsPage({ mode }: { mode: 'tags' | 'artists' }) {
  const navigate = useNavigate();
  const { openDetails } = useOverlays();
  const { locale, t, formatCount } = useI18n();
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const {
    query,
    setQuery,
    selectedNs,
    setSelectedNs,
    tagViewMode,
    sortBy,
    isLoading,
    isDetailView,
    showSortBar,
    groups,
    preparedGroups,
    activeGroup,
    visibleItems,
    visibleCount,
    previewMap,
    loadingTagQueries,
    hasMoreItems,
    cycleViewMode,
    selectSort,
    rerollRandom,
    loadMore,
    resetView,
  } = useTagBrowser(mode);

  useInfiniteScroll(loadMoreRef, {
    enabled: hasMoreItems,
    onLoadMore: loadMore,
  });

  const openTagSearch = (stat: TagStat) => {
    recordTagInteraction(stat.namespace, stat.text);
    navigate(`/?q=${encodeURIComponent(formatTagQuery(stat.namespace, stat.text))}`);
  };

  const openWorkFromRow = (stat: TagStat, works: Archive[], archive: Archive) => {
    recordTagInteraction(stat.namespace, stat.text);
    if (archive.isTankoubon) {
      navigate(`/tankoubons/${encodeURIComponent(archive.id)}`);
      return;
    }
    setReadingQueueFromArchives(works, archive.id);
    navigate(`/read/${encodeURIComponent(archive.id)}`);
  };

  const CurrentViewIcon = VIEW_MODE_META[tagViewMode].icon;
  const nextViewMode = VIEW_MODE_CYCLE[(VIEW_MODE_CYCLE.indexOf(tagViewMode) + 1) % VIEW_MODE_CYCLE.length];
  const currentViewLabel = t(VIEW_MODE_META[tagViewMode].labelKey);
  const nextViewLabel = t(VIEW_MODE_META[nextViewMode].labelKey);

  const pageTitle = mode === 'artists' ? t('nav.artists') : t('nav.tags');
  const searchPlaceholder =
    mode === 'artists' ? t('tags.searchArtistsPlaceholder') : t('tags.searchTagsPlaceholder');

  return (
    <AppShell title={pageTitle} onTitleClick={resetView}>
      <div className="mb-4 flex flex-col gap-3 sm:mb-5">
        <div className="flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-1.5 pl-4 focus-within:ring-2 focus-within:ring-[var(--accent)]/40">
          <Search className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="min-w-0 flex-1 bg-transparent px-2 py-1 text-base focus:outline-none sm:text-sm"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
              aria-label={t('tags.clearFilter')}
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {isDetailView && (
            <button
              type="button"
              onClick={cycleViewMode}
              className="rounded-full p-2 text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
              title={t('tags.switchViewTitle', { current: currentViewLabel, next: nextViewLabel })}
              aria-label={t('tags.switchViewAria', { current: currentViewLabel })}
            >
              <CurrentViewIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        {mode === 'tags' && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedNs('all')}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                selectedNs === 'all'
                  ? 'bg-[var(--fg)] text-[var(--bg)]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {t('common.all')}
            </button>
            {groups.map((g) => (
              <button
                key={g.namespace}
                type="button"
                onClick={() => setSelectedNs(g.namespace)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  selectedNs === g.namespace
                    ? 'bg-[var(--accent)] text-white'
                    : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {namespaceLabel(g.namespace, locale)} ({g.tags.length})
              </button>
            ))}
          </div>
        )}

        {showSortBar && (
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[var(--fg-muted)]">{t('tags.sortByLabel')}</span>
              {SORT_TABS.map(([value, labelKey]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => selectSort(value)}
                  className={`rounded-full px-2.5 py-1 font-semibold transition ${
                    sortBy === value
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--surface-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {t(labelKey)}
                </button>
              ))}
              {sortBy === 'random' && (
                <button
                  type="button"
                  onClick={rerollRandom}
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-semibold text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
                  title={t('sort.rerollRandom')}
                  aria-label={t('sort.rerollRandom')}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {activeGroup && (
              <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--fg-muted)] sm:px-2.5 sm:text-xs">
                {formatCount('item', activeGroup.items.length)}
              </span>
            )}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--fg-muted)]">
          <LoaderCircle className="h-5 w-5 animate-spin text-[var(--accent)]" />
          <span>{t('common.loading')}</span>
        </div>
      ) : preparedGroups.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] py-16 text-center text-sm text-[var(--fg-muted)]">
          {mode === 'artists' ? t('tags.emptyArtists') : t('tags.emptyTags')}
        </div>
      ) : !isDetailView ? (
        <TagAllDirectory
          groups={preparedGroups}
          onSelectNamespace={setSelectedNs}
          onOpenTag={openTagSearch}
        />
      ) : activeGroup ? (
        <div className="space-y-4 sm:space-y-5">
          {tagViewMode === 'rows' ? (
            <div className="flex flex-col gap-4 sm:gap-5">
              {visibleItems.map((item) => {
                const entry = previewMap.get(item.tagQuery);
                const works = entry?.archives ?? [];
                return (
                  <TagRowShelf
                    key={`${item.stat.namespace ?? ''}:${item.stat.text}`}
                    item={item}
                    works={works}
                    totalCount={entry ? entry.total : item.stat.weight}
                    loading={loadingTagQueries.has(item.tagQuery)}
                    onOpenTag={() => openTagSearch(item.stat)}
                    onOpenWork={(arc) => openWorkFromRow(item.stat, works, arc)}
                    onOpenDetails={openDetails}
                  />
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 md:grid-cols-4 lg:grid-cols-5">
              {visibleItems.map((item) => {
                const entry = previewMap.get(item.tagQuery);
                return (
                  <TagCoverCard
                    key={`${item.stat.namespace ?? ''}:${item.stat.text}`}
                    item={item}
                    works={entry?.archives ?? []}
                    mosaic={tagViewMode === 'mosaic'}
                    loading={loadingTagQueries.has(item.tagQuery)}
                    onClick={() => openTagSearch(item.stat)}
                  />
                );
              })}
            </div>
          )}

          {hasMoreItems && (
            <div ref={loadMoreRef} className="flex justify-center pt-2">
              <button
                type="button"
                onClick={loadMore}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-6 py-2.5 text-xs font-bold text-[var(--fg)] shadow-xs transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                {t('tags.showMoreRemaining', {
                  count: formatCount('item', activeGroup.items.length - visibleCount),
                })}
              </button>
            </div>
          )}
        </div>
      ) : null}
    </AppShell>
  );
}
