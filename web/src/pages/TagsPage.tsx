import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpDown,
  Check,
  Eye,
  EyeOff,
  Filter,
  LayoutGrid,
  List,
  LoaderCircle,
  Rows3,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api } from '@/api/client';
import type { Archive, TagStat } from '@/api/types';
import { AppShell } from '@/components/AppShell';
import { LoadMoreFooter } from '@/components/LoadMoreFooter';
import { CategoryChipBar } from '@/features/library/CategoryChipBar';
import { TagAllDirectory } from '@/features/tags/TagAllDirectory';
import { TagBulkVisibilitySheet } from '@/features/tags/TagBulkVisibilitySheet';
import { TagCoverCard } from '@/features/tags/TagCoverCard';
import { TagRowShelf } from '@/features/tags/TagRowShelf';
import { useTagBrowser, type DisplayTagItem } from '@/features/tags/useTagBrowser';
import { useImeSyncedInput } from '@/hooks/useImeSyncedInput';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useOpenArchive } from '@/hooks/useOpenArchive';
import { useOutsideClick } from '@/hooks/useOutsideClick';
import { useSessionScrollRestore } from '@/hooks/useSessionScrollRestore';
import { useI18n, type MessageKey } from '@/i18n';
import { extractCategoryStats, formatTagQuery, namespaceLabel, normalizeTagKey } from '@/lib/tags';
import { invalidateArchiveMutations } from '@/queries/keys';
import { useTagStats } from '@/queries/library';
import { recordTagInteraction } from '@/stores/frequentTags';
import { useJobActions } from '@/stores/jobs';
import { useOverlayActions } from '@/stores/overlays';
import type { TagSortBy, TagViewMode } from '@/stores/settings';

const VISIBILITY_API_CHUNK_SIZE = 500;

const VIEW_MODES: readonly { value: TagViewMode; labelKey: MessageKey; icon: typeof List }[] = [
  { value: 'list', labelKey: 'tags.viewList', icon: List },
  { value: 'single', labelKey: 'tags.viewSingle', icon: LayoutGrid },
  { value: 'rows', labelKey: 'tags.viewRows', icon: Rows3 },
];

const SORT_OPTIONS: readonly { value: TagSortBy; labelKey: MessageKey; shortKey: MessageKey }[] = [
  { value: 'count', labelKey: 'tags.sortCount', shortKey: 'tags.sortCountShort' },
  { value: 'name', labelKey: 'tags.sortName', shortKey: 'tags.sortNameShort' },
  { value: 'random', labelKey: 'tags.sortRandom', shortKey: 'tags.sortRandom' },
];

function statToApiTag(stat: TagStat): string {
  const ns = stat.namespace.trim();
  return ns ? `${ns}:${stat.text}` : stat.text;
}

export function TagsPage({ mode }: { mode: 'tags' | 'artists' }) {
  const navigate = useNavigate();
  const openArchive = useOpenArchive();
  const { openDetails } = useOverlayActions();
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { locale, t, formatCount } = useI18n();

  const [managing, setManaging] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [bulkSheetOpen, setBulkSheetOpen] = useState(false);
  const [submittingVisibility, setSubmittingVisibility] = useState(false);

  const loadMoreRef = useRef<HTMLDivElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  const {
    query,
    setQuery,
    selectedNs,
    setSelectedNs,
    effectiveNs,
    effectiveCategory,
    selectCategory,
    tagVisibility,
    setTagVisibility,
    tagViewMode,
    effectiveViewMode,
    setTagViewMode,
    sortBy,
    isLoading,
    showSortControl,
    modeStats,
    visibleTotalCount,
    hiddenTotalCount,
    groups,
    preparedGroups,
    visibleItems,
    visibleCount,
    totalFilteredCount,
    previewMap,
    loadingTagQueries,
    hasMoreItems,
    selectSort,
    loadMore,
    resetView,
  } = useTagBrowser(mode, managing);

  const searchInput = useImeSyncedInput(query, setQuery);

  useSessionScrollRestore(!isLoading);

  useInfiniteScroll(loadMoreRef, {
    enabled: hasMoreItems,
    onLoadMore: loadMore,
  });

  useOutsideClick(sortMenuRef, () => setSortMenuOpen(false), sortMenuOpen);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sortMenuOpen]);

  const { data: globalTagStats = [] } = useTagStats(!managing, false);
  const categories = useMemo(
    () => extractCategoryStats(globalTagStats, locale),
    [globalTagStats, locale]
  );

  const statByKey = useMemo(() => {
    const map = new Map<string, TagStat>();
    for (const s of modeStats) {
      map.set(normalizeTagKey(s.namespace, s.text), s);
    }
    return map;
  }, [modeStats]);

  const availableNamespaces = useMemo(() => groups.map((g) => g.namespace), [groups]);
  const totalInCurrentVisibility = tagVisibility === 'hidden' ? hiddenTotalCount : visibleTotalCount;
  const activeSortMeta = SORT_OPTIONS.find((opt) => opt.value === sortBy) ?? SORT_OPTIONS[0];
  const isFiltered = query.trim() !== '';

  const openTagSearch = (stat: TagStat) => {
    recordTagInteraction(stat.namespace, stat.text);
    const params = new URLSearchParams();
    params.set('q', formatTagQuery(stat.namespace, stat.text));
    if (effectiveCategory) params.set('category', effectiveCategory);
    if (stat.hidden) params.set('includeHidden', '1');
    navigate(`/?${params.toString()}`);
  };

  const openWorkFromRow = (stat: TagStat, works: Archive[], archive: Archive) => {
    recordTagInteraction(stat.namespace, stat.text);
    openArchive(archive, works);
  };

  const toggleManageMode = () => {
    setSortMenuOpen(false);
    setSelectedKeys(new Set());
    if (managing) {
      setManaging(false);
      setTagVisibility('visible');
    } else {
      setManaging(true);
    }
  };

  const toggleSelectStat = (stat: TagStat) => {
    if (stat.namespace === 'date_added') return;
    const key = normalizeTagKey(stat.namespace, stat.text);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectNamespace = (_ns: string, items: DisplayTagItem[]) => {
    const keys = items
      .filter((it) => it.stat.namespace !== 'date_added')
      .map((it) => normalizeTagKey(it.stat.namespace, it.stat.text));
    if (keys.length === 0) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      const allSelected = keys.every((k) => next.has(k));
      if (allSelected) {
        for (const k of keys) next.delete(k);
      } else {
        for (const k of keys) next.add(k);
      }
      return next;
    });
  };

  const applyVisibilityTags = async (tagStrings: string[], hidden: boolean, allowUndo: boolean) => {
    if (tagStrings.length === 0) return;
    setSubmittingVisibility(true);
    let updatedTotal = 0;
    let anySucceeded = false;
    try {
      for (let i = 0; i < tagStrings.length; i += VISIBILITY_API_CHUNK_SIZE) {
        const chunk = tagStrings.slice(i, i + VISIBILITY_API_CHUNK_SIZE);
        const res = await api.updateTagVisibility({ hidden, tags: chunk });
        anySucceeded = true;
        updatedTotal += res.updated;
      }
      setSelectedKeys(new Set());
      setBulkSheetOpen(false);

      const message = hidden
        ? t('tags.hiddenDone', { count: formatCount('item', updatedTotal) })
        : t('tags.shownDone', { count: formatCount('item', updatedTotal) });
      notify(
        message,
        'info',
        allowUndo && updatedTotal > 0
          ? {
              action: {
                label: t('tags.undo'),
                onClick: () => {
                  void applyVisibilityTags(tagStrings, !hidden, false);
                },
              },
            }
          : undefined
      );
    } catch {
      notify(t('tags.visibilityUpdateFailed'), 'error');
    } finally {
      if (anySucceeded) {
        await invalidateArchiveMutations(queryClient);
      }
      setSubmittingVisibility(false);
    }
  };

  const handleApplySelected = () => {
    const stats: TagStat[] = [];
    for (const key of selectedKeys) {
      const found = statByKey.get(key);
      if (found && found.namespace !== 'date_added') {
        stats.push(found);
      }
    }
    if (stats.length === 0) return;
    void applyVisibilityTags(stats.map(statToApiTag), tagVisibility === 'visible', true);
  };

  const handleApplyBulk = (candidates: TagStat[]) => {
    const valid = candidates.filter((c) => c.namespace !== 'date_added');
    if (valid.length === 0) return;
    void applyVisibilityTags(valid.map(statToApiTag), tagVisibility === 'visible', true);
  };

  const handleSortChoice = (next: TagSortBy) => {
    const reselectedRandom = selectSort(next);
    setSortMenuOpen(false);
    if (reselectedRandom) {
      notify(t('tags.randomShuffled'), 'info', { durationMs: 2200 });
    }
  };

  const pageTitle = mode === 'artists' ? t('nav.artists') : t('nav.tags');
  const searchPlaceholder =
    mode === 'artists' ? t('tags.searchArtistsPlaceholder') : t('tags.searchTagsPlaceholder');

  const headerLeft = managing ? (
    <div
      role="group"
      aria-label={t('tags.visibilityView')}
      className="inline-flex shrink-0 rounded-full bg-[var(--surface-2)] p-0.5 text-xs"
    >
      <button
        type="button"
        aria-pressed={tagVisibility === 'visible'}
        onClick={() => {
          setTagVisibility('visible');
          setSelectedKeys(new Set());
        }}
        className={`whitespace-nowrap rounded-full px-3 py-1 font-semibold tabular-nums transition ${
          tagVisibility === 'visible'
            ? 'bg-[var(--accent)] text-white shadow-xs'
            : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
        }`}
      >
        {t('tags.visibilityVisible')} {visibleTotalCount}
      </button>
      <button
        type="button"
        aria-pressed={tagVisibility === 'hidden'}
        onClick={() => {
          setTagVisibility('hidden');
          setSelectedKeys(new Set());
        }}
        className={`whitespace-nowrap rounded-full px-3 py-1 font-semibold tabular-nums transition ${
          tagVisibility === 'hidden'
            ? 'bg-[var(--accent)] text-white shadow-xs'
            : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
        }`}
      >
        {t('tags.visibilityHidden')} {hiddenTotalCount}
      </button>
    </div>
  ) : undefined;

  const headerRight = managing ? (
    <button
      type="button"
      onClick={toggleManageMode}
      className="shrink-0 whitespace-nowrap rounded-full bg-[var(--fg)] px-3.5 py-1.5 text-xs font-bold text-[var(--bg)] transition hover:opacity-90"
    >
      {t('tags.done')}
    </button>
  ) : (
    <>
      <div
        role="group"
        aria-label={t('tags.viewModeGroup')}
        className="inline-flex shrink-0 rounded-full bg-[var(--surface-2)] p-0.5"
      >
        {VIEW_MODES.map(({ value, labelKey, icon: Icon }) => {
          const active = tagViewMode === value;
          const label = t(labelKey);
          return (
            <button
              key={value}
              type="button"
              onClick={() => {
                setTagViewMode(value);
                setSortMenuOpen(false);
              }}
              aria-pressed={active}
              aria-label={label}
              title={label}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                active
                  ? 'bg-[var(--accent)] text-white shadow-xs'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              <Icon className="h-4 w-4" />
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={toggleManageMode}
        aria-label={t('tags.manage')}
        title={t('tags.manage')}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)] transition hover:text-[var(--fg)] sm:w-auto sm:gap-1.5 sm:px-3"
      >
        <SlidersHorizontal className="h-4 w-4 shrink-0" />
        <span className="hidden whitespace-nowrap text-xs font-semibold sm:inline">
          {t('tags.manage')}
        </span>
      </button>
    </>
  );

  const sortControl = showSortControl ? (
    <div
      ref={sortMenuRef}
      className={`relative flex shrink-0 items-center pb-1.5 ${
        mode === 'tags' ? 'border-l border-[var(--border)] pl-2' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => setSortMenuOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={sortMenuOpen}
        aria-label={t('tags.sortByLabel')}
        className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-1.5 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-2)]"
      >
        <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
        <span>{t(activeSortMeta.shortKey)}</span>
      </button>
      {sortMenuOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-1.5 w-36 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--glass)] p-1 text-xs shadow-xl backdrop-blur-md"
        >
          {SORT_OPTIONS.map((opt) => {
            const active = sortBy === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => handleSortChoice(opt.value)}
                className={`flex w-full items-center justify-between whitespace-nowrap rounded-xl px-3 py-2 text-left font-medium transition ${
                  active
                    ? 'bg-[var(--surface-2)] text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--fg)]'
                }`}
              >
                <span>{t(opt.labelKey)}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.75} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  ) : null;

  return (
    <AppShell
      title={pageTitle}
      onTitleClick={resetView}
      headerLeft={headerLeft}
      headerRight={headerRight}
    >
      <div className="mb-3.5 flex flex-col gap-2.5 sm:mb-4">
        {managing && tagViewMode !== 'list' && (
          <div className="rounded-xl bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--accent)]">
            {t('tags.manageAutoListHint')}
          </div>
        )}

        {/* Row 2: Pure search pill only */}
        <div className="flex h-10 items-center gap-1.5 rounded-full bg-[var(--surface-2)] pl-3.5 pr-2 focus-within:ring-2 focus-within:ring-[var(--accent)]/40">
          <Search className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
          <input
            type="text"
            value={searchInput.value}
            onChange={searchInput.onChange}
            onCompositionStart={searchInput.onCompositionStart}
            onCompositionEnd={searchInput.onCompositionEnd}
            placeholder={searchPlaceholder}
            className="min-w-0 flex-1 bg-transparent text-base focus:outline-none sm:text-sm"
          />
          {searchInput.value && (
            <button
              type="button"
              onClick={() => searchInput.setValue('')}
              className="shrink-0 rounded-full p-1 text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
              aria-label={t('tags.clearFilter')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {!managing && categories.length > 0 && (
          <div className="[&>div]:mb-0">
            <CategoryChipBar
              categories={categories}
              activeCategory={effectiveCategory}
              onSelect={selectCategory}
              showCount={false}
            />
          </div>
        )}

        {/* Row 3: Underline namespace tabs (left) + fixed sort button (right) */}
        {mode === 'tags' ? (
          <div className="flex items-end justify-between gap-1 border-b border-[var(--border)]">
            <div className="no-scrollbar tab-fade-right flex min-w-0 flex-1 items-center gap-4 overflow-x-auto pr-5">
              <button
                type="button"
                onClick={() => {
                  setSelectedNs('all');
                  setSortMenuOpen(false);
                }}
                className={`relative shrink-0 whitespace-nowrap pb-2.5 pt-1 text-xs font-semibold transition ${
                  selectedNs === 'all'
                    ? 'text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                <span>{t('common.all')}</span>
                <span className="ml-1 text-[11px] tabular-nums opacity-60">
                  {totalInCurrentVisibility}
                </span>
                {selectedNs === 'all' && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--fg)]" />
                )}
              </button>

              {groups.map((g) => {
                const active = selectedNs === g.namespace;
                return (
                  <button
                    key={g.namespace}
                    type="button"
                    onClick={() => {
                      setSelectedNs(g.namespace);
                      setSortMenuOpen(false);
                    }}
                    className={`relative shrink-0 whitespace-nowrap pb-2.5 pt-1 text-xs font-semibold transition ${
                      active
                        ? 'text-[var(--fg)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    <span>{namespaceLabel(g.namespace, locale)}</span>
                    <span className="ml-1 text-[11px] tabular-nums opacity-60">
                      {g.tags.length}
                    </span>
                    {active && (
                      <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--fg)]" />
                    )}
                  </button>
                );
              })}
            </div>
            {sortControl}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-1.5 pt-0.5">
            <span className="text-xs font-medium tabular-nums text-[var(--fg-muted)]">
              {tagVisibility === 'hidden'
                ? t('tags.hiddenCountSummary', { count: formatCount('item', hiddenTotalCount) })
                : formatCount('item', totalFilteredCount)}
            </span>
            {sortControl}
          </div>
        )}

        {isFiltered && (
          <div className="-mt-1 text-[11px] tabular-nums text-[var(--fg-muted)]">
            {t('tags.filteredCount', { count: formatCount('item', totalFilteredCount) })}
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
      ) : effectiveViewMode === 'list' ? (
        <TagAllDirectory
          groups={preparedGroups}
          managing={managing}
          selectedKeys={selectedKeys}
          onOpenTag={openTagSearch}
          onToggleSelect={toggleSelectStat}
          onToggleSelectNamespace={toggleSelectNamespace}
        />
      ) : (
        <div className="space-y-4 sm:space-y-5">
          {effectiveViewMode === 'rows' ? (
            <div className="flex flex-col gap-4 sm:gap-5">
              {visibleItems.map((item) => {
                const entry = previewMap.get(item.tagQuery);
                const works = entry?.archives ?? [];
                return (
                  <TagRowShelf
                    key={normalizeTagKey(item.stat.namespace, item.stat.text)}
                    item={item}
                    works={works}
                    totalCount={entry ? entry.total : item.stat.count}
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
                    key={normalizeTagKey(item.stat.namespace, item.stat.text)}
                    item={item}
                    works={entry?.archives ?? []}
                    loading={loadingTagQueries.has(item.tagQuery)}
                    showNamespaceDot={mode === 'tags' && effectiveNs === 'all'}
                    onClick={() => openTagSearch(item.stat)}
                  />
                );
              })}
            </div>
          )}

          {hasMoreItems && (
            <LoadMoreFooter
              sentinelRef={loadMoreRef}
              isFetchingNextPage={false}
              hasNextPage={hasMoreItems}
              onLoadMore={loadMore}
              buttonLabel={t('tags.showMoreRemaining', {
                count: formatCount('item', totalFilteredCount - visibleCount),
              })}
              className="flex justify-center pt-2"
            />
          )}
        </div>
      )}

      {/* Floating bottom action bar for Manage Mode */}
      {managing && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-30 flex justify-center px-3 lg:left-76">
          <div className="pointer-events-auto flex w-full max-w-md items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--glass)] p-2.5 shadow-2xl backdrop-blur-md">
            <button
              type="button"
              disabled={submittingVisibility}
              onClick={() => setBulkSheetOpen(true)}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--surface-2)] px-3 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-3)] disabled:opacity-50"
            >
              <Filter className="h-4 w-4 shrink-0" />
              <span>{t('tags.bulkRulesButton')}</span>
            </button>
            <button
              type="button"
              disabled={selectedKeys.size === 0 || submittingVisibility}
              onClick={handleApplySelected}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--accent)] px-4 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-45"
            >
              {submittingVisibility ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : tagVisibility === 'hidden' ? (
                <Eye className="h-4 w-4 shrink-0" />
              ) : (
                <EyeOff className="h-4 w-4 shrink-0" />
              )}
              <span>
                {tagVisibility === 'hidden'
                  ? t('tags.actionShowCount', { count: selectedKeys.size })
                  : t('tags.actionHideCount', { count: selectedKeys.size })}
              </span>
            </button>
          </div>
        </div>
      )}

      <TagBulkVisibilitySheet
        open={bulkSheetOpen}
        onClose={() => setBulkSheetOpen(false)}
        mode={mode}
        tagVisibility={tagVisibility}
        modeStats={modeStats}
        availableNamespaces={availableNamespaces}
        submitting={submittingVisibility}
        onApply={handleApplyBulk}
      />
    </AppShell>
  );
}
