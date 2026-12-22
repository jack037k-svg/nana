import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, UserRound } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { HomeShelf, HomeShelfSort } from '@/api/types';
import { HorizontalArchiveShelf } from '@/components/HorizontalArchiveShelf';
import { SearchQueryChipInput } from '@/components/SearchQueryChipInput';
import { isImeComposingEvent, useImeSyncedSearchQuery } from '@/hooks/useImeSyncedInput';
import { useOutsideClick } from '@/hooks/useOutsideClick';
import { useTagSuggestions } from '@/hooks/useTagSuggestions';
import { useI18n } from '@/i18n';
import {
  ARTIST_ROW_COUNT_OPTIONS,
  buildQueryShelfCacheKey,
  extractContinueReading,
  HOME_SHELF_SORT_OPTIONS,
  homeSortLabelKey,
  mapHomeSortToSearchSort,
  pickRandomArtistTags,
  resolveAutoShelfTitle,
  resolveShelfTitle,
  SHELF_LIMIT_OPTIONS,
} from '@/lib/homeShelves';
import { createSeededRng } from '@/lib/random';
import {
  getActiveSearchToken,
  getAppliedTagKeys,
  normalizeSearchFilter,
  removeActiveSearchToken,
  toggleSearchTagChip,
  upsertSearchTagChip,
} from '@/lib/searchQuery';
import { extractCategoryStats } from '@/lib/tags';
import { queryKeys } from '@/queries/keys';
import { useContinueReading, useTagStats } from '@/queries/library';
import { HomeShelfIcon } from './HomeShelfIcon';

const NOOP = () => {};
const PREVIEW_WIDTH_CLASS = 'w-[74px] sm:w-[86px]';

interface HomeShelfDetailEditorProps {
  draft: HomeShelf;
  onChange: (next: HomeShelf) => void;
}

function previewIcon(shelf: HomeShelf) {
  return <HomeShelfIcon shelf={shelf} className="h-3.5 w-3.5" />;
}

export function HomeShelfDetailEditor({ draft, onChange }: HomeShelfDetailEditorProps) {
  const { locale, t, formatCount, formatNumber } = useI18n();
  const [previewSeed, setPreviewSeed] = useState(1);
  const [excludeNext, setExcludeNext] = useState(false);
  const [filterFocused, setFilterFocused] = useState(false);
  const filterContainerRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useOutsideClick(filterContainerRef, () => setFilterFocused(false), filterFocused);

  const {
    chips: filterChips,
    freeText: filterFreeText,
    isComposingRef: filterComposingRef,
    onInputChange: onFilterInputChange,
    onCompositionStart: onFilterCompositionStart,
    onCompositionEnd: onFilterCompositionEnd,
    applyState: applyFilterState,
  } = useImeSyncedSearchQuery(draft.filter ?? '', (nextFilter) => {
    onChange({ ...draftRef.current, filter: nextFilter });
  });

  // Debounce text filter so live preview requests stay smooth.
  const [debouncedFilter, setDebouncedFilter] = useState(draft.filter ?? '');
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedFilter(draft.filter ?? '');
    }, 250);
    return () => window.clearTimeout(timer);
  }, [draft.filter]);

  const { data: tagStats = [] } = useTagStats(true);
  const categories = useMemo(() => extractCategoryStats(tagStats, locale), [tagStats, locale]);

  const activeToken = useMemo(() => getActiveSearchToken(filterFreeText), [filterFreeText]);
  const appliedKeys = useMemo(() => {
    const keys = getAppliedTagKeys(filterFreeText);
    for (const chip of filterChips) keys.add(chip.key);
    return keys;
  }, [filterChips, filterFreeText]);
  const { candidates: tagCandidates, popularTags } = useTagSuggestions({
    enabled: draft.type === 'query' && filterFocused,
    token: activeToken.token,
    isTyping: activeToken.isTyping,
    candidateLimit: 8,
  });

  // --- Live Preview Queries ---
  const isQuery = draft.type === 'query';
  const isContinue = draft.type === 'continue';
  const isArtists = draft.type === 'random_artists';
  const isRandomSort = isQuery && (draft.sort ?? 'dateAdded') === 'random';
  const limit = draft.limit ?? 12;
  const rowCount = draft.rowCount ?? 3;

  const { data: recentRes, isLoading: isLoadingContinue } = useContinueReading(isContinue);
  const continueItems = useMemo(
    () => (isContinue ? extractContinueReading(recentRes?.items ?? [], limit) : []),
    [isContinue, recentRes?.items, limit]
  );

  const previewShelfForQuery = useMemo<HomeShelf>(
    () => ({ ...draft, filter: debouncedFilter }),
    [draft, debouncedFilter]
  );
  const normalizedFilter = useMemo(
    () => (debouncedFilter.trim() ? normalizeSearchFilter(debouncedFilter) : undefined),
    [debouncedFilter]
  );
  const queryKeyParams = useMemo(
    () => buildQueryShelfCacheKey(previewShelfForQuery),
    [previewShelfForQuery]
  );

  const {
    data: queryPreviewData,
    isLoading: isLoadingQueryPreview,
    isFetching: isFetchingQueryPreview,
  } = useQuery({
    queryKey: queryKeys.homeShelfPreview(queryKeyParams, isRandomSort ? previewSeed : 0),
    queryFn: async () => {
      if (isRandomSort) {
        const res = await api.searchRandom({
          count: limit,
          category: draft.category?.trim() || undefined,
          filter: normalizedFilter,
          newonly: draft.newOnly,
          favoriteonly: draft.favoriteOnly,
          hidecompleted: draft.hideCompleted,
          untaggedonly: draft.untaggedOnly,
        });
        return { items: res.items, total: res.total };
      }
      const res = await api.search({
        start: 0,
        length: limit,
        category: draft.category?.trim() || undefined,
        filter: normalizedFilter,
        sortby: mapHomeSortToSearchSort(draft.sort),
        order: draft.order ?? 'desc',
        newonly: draft.newOnly,
        favoriteonly: draft.favoriteOnly,
        hidecompleted: draft.hideCompleted,
        untaggedonly: draft.untaggedOnly,
      });
      return { items: res.items, total: res.total };
    },
    staleTime: isRandomSort ? 30_000 : 15_000,
    enabled: isQuery,
  });

  const pickedArtists = useMemo(() => {
    if (!isArtists) return [];
    const rng = createSeededRng(previewSeed * 2654435761 + 17);
    return pickRandomArtistTags(tagStats, rowCount, rng);
  }, [isArtists, tagStats, rowCount, previewSeed]);

  const artistPreviewQueries = useMemo(
    () => pickedArtists.slice(0, 2).map((a) => a.query),
    [pickedArtists]
  );

  const { data: artistPreviewsRes, isLoading: isLoadingArtistPreview } = useQuery({
    queryKey: queryKeys.homeArtistPreviews(limit, artistPreviewQueries),
    queryFn: () => api.getTagPreviews(artistPreviewQueries, limit),
    staleTime: 60_000,
    enabled: isArtists && artistPreviewQueries.length > 0,
  });

  const autoTitle = resolveAutoShelfTitle(draft, t);
  const displayTitle = resolveShelfTitle(draft, t);
  const canReroll = isRandomSort || isArtists;

  const queryItems = queryPreviewData?.items ?? [];
  const queryTotal = queryPreviewData?.total ?? 0;

  const isZeroMatch =
    (isContinue && !isLoadingContinue && continueItems.length === 0) ||
    (isQuery && !isLoadingQueryPreview && !isFetchingQueryPreview && queryTotal === 0);

  const handleAppendTag = (ns: string | null | undefined, text: string) => {
    if (activeToken.isTyping) {
      const nextChips = upsertSearchTagChip(filterChips, ns, text, excludeNext || activeToken.isNeg);
      const nextFreeText = removeActiveSearchToken(filterFreeText);
      applyFilterState(nextChips, nextFreeText, true);
    } else {
      const nextChips = toggleSearchTagChip(filterChips, ns, text, excludeNext);
      applyFilterState(nextChips, filterFreeText, true);
    }
    setExcludeNext(false);
    filterInputRef.current?.focus();
  };

  const handleRemoveFilterChip = (key: string) => {
    applyFilterState(
      filterChips.filter((c) => c.key !== key),
      filterFreeText,
      true
    );
    filterInputRef.current?.focus();
  };

  return (
    <div className="space-y-4">
      {/* Live Visual Shelf Preview */}
      <div
        className={`space-y-2.5 rounded-2xl border p-3 ${
          isZeroMatch
            ? 'border-amber-500/40 bg-amber-500/10'
            : 'border-[var(--border)] bg-[var(--surface)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                isZeroMatch
                  ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                  : 'bg-[var(--surface-2)] text-[var(--fg)]'
              }`}
            >
              {t('homeEditor.previewLabel')}
            </span>
            <span
              className={`truncate text-[11px] font-medium ${
                isZeroMatch ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--fg-muted)]'
              }`}
            >
              {isArtists
                ? t('homeEditor.previewArtistsCaption', { rows: rowCount, limit })
                : isZeroMatch
                  ? t('homeEditor.previewZeroCaption')
                  : isContinue
                    ? t('homeEditor.previewMatchCaption', {
                        total: formatCount('book', continueItems.length),
                        shown: continueItems.length,
                      })
                    : t('homeEditor.previewMatchCaption', {
                        total: formatCount('book', queryTotal),
                        shown: queryItems.length,
                      })}
            </span>
          </div>

          {canReroll && (
            <button
              type="button"
              onClick={() => setPreviewSeed((s) => s + 1)}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--fg-muted)] transition hover:text-[var(--fg)]"
            >
              <RefreshCw className={`h-3 w-3 ${isFetchingQueryPreview ? 'animate-spin' : ''}`} />
              <span>{t('shelf.shuffle')}</span>
            </button>
          )}
        </div>

        {isZeroMatch ? (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-amber-500/40 bg-[var(--bg)]/60 px-3 py-4 text-xs text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{t('homeEditor.previewZeroHint')}</span>
          </div>
        ) : isArtists ? (
          <div className="space-y-2.5">
            {pickedArtists.slice(0, 2).map((artist) => {
              const entry = artistPreviewsRes?.previews[artist.query];
              const works = entry?.archives ?? [];
              const total = entry ? entry.total : artist.totalCount;
              return (
                <HorizontalArchiveShelf
                  key={artist.key}
                  title={artist.name}
                  icon={<UserRound className="h-3.5 w-3.5" />}
                  badgeText={formatCount('book', total)}
                  archives={works}
                  loading={isLoadingArtistPreview && works.length === 0}
                  skeletonCount={4}
                  widthClassOverride={PREVIEW_WIDTH_CLASS}
                  preview
                  onOpen={NOOP}
                  onDetails={NOOP}
                />
              );
            })}
            {rowCount > 2 && (
              <p className="text-[11px] text-[var(--fg-muted)]">
                {t('homeEditor.previewMoreArtistRows', { count: rowCount - 2 })}
              </p>
            )}
          </div>
        ) : (
          <HorizontalArchiveShelf
            title={displayTitle}
            icon={previewIcon(draft)}
            badgeText={
              isContinue
                ? continueItems.length > 0
                  ? formatCount('book', continueItems.length)
                  : undefined
                : queryTotal > 0
                  ? formatCount('book', queryTotal)
                  : undefined
            }
            archives={isContinue ? continueItems : queryItems}
            loading={isContinue ? isLoadingContinue : isLoadingQueryPreview || (isRandomSort && isFetchingQueryPreview)}
            skeletonCount={5}
            widthClassOverride={PREVIEW_WIDTH_CLASS}
            preview
            onOpen={NOOP}
            onDetails={NOOP}
          />
        )}
      </div>

      {/* Title */}
      <label className="block space-y-1">
        <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.titleLabel')}</span>
        <input
          type="text"
          value={draft.title ?? ''}
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
          placeholder={autoTitle}
          maxLength={120}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--fg)] placeholder:text-[var(--fg-muted)] focus:border-[var(--accent)] focus:outline-none"
        />
      </label>

      {isQuery && (
        <>
          {/* Category */}
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--fg)]">{t('ns.category')}</span>
            <select
              value={draft.category ?? ''}
              onChange={(e) => onChange({ ...draft, category: e.target.value || undefined })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--fg)]"
            >
              <option value="">{t('homeEditor.categoryAny')}</option>
              {categories.map((cat) => (
                <option key={cat.text} value={cat.text}>
                  {cat.text} ({formatNumber(cat.count)})
                </option>
              ))}
            </select>
          </label>

          {/* Tag / Search query */}
          <div ref={filterContainerRef} className="space-y-2">
            <div className="space-y-1">
              <span className="block text-xs font-bold text-[var(--fg)]">{t('homeEditor.filterLabel')}</span>
              <SearchQueryChipInput
                variant="field"
                focused={filterFocused}
                chips={filterChips}
                inputValue={filterFreeText}
                inputRef={filterInputRef}
                maxLength={2000}
                placeholder={filterChips.length > 0 ? t('search.placeholderMore') : t('homeEditor.filterPlaceholder')}
                ariaLabel={t('homeEditor.filterLabel')}
                onInputChange={onFilterInputChange}
                onCompositionStart={onFilterCompositionStart}
                onCompositionEnd={onFilterCompositionEnd}
                onFocus={() => setFilterFocused(true)}
                onKeyDown={(e) => {
                  if (isImeComposingEvent(e, filterComposingRef)) return;
                  if (e.key === 'Escape' && filterFocused) {
                    e.stopPropagation();
                    setFilterFocused(false);
                    filterInputRef.current?.blur();
                    return;
                  }
                  if (e.key === 'Backspace' && filterFreeText === '' && filterChips.length > 0) {
                    e.preventDefault();
                    applyFilterState(filterChips.slice(0, -1), '', true);
                  }
                }}
                onRemoveChip={handleRemoveFilterChip}
              />
            </div>

            {filterFocused && (
              <div className="space-y-1.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[var(--fg-muted)]">
                    {activeToken.isTyping ? t('search.tagSuggestions') : t('nav.frequentTags')}
                  </span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setExcludeNext((v) => !v)}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold transition ${
                      excludeNext
                        ? 'bg-rose-500/15 text-rose-500 ring-1 ring-rose-500/35'
                        : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
                    }`}
                  >
                    {excludeNext ? t('search.excludeModeOn') : t('search.addWithExclude')}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(activeToken.isTyping ? tagCandidates : popularTags).map((tag) => {
                    const ns = tag.namespace ?? '';
                    const key = `${ns}:${tag.text}`;
                    const applied = appliedKeys.has(`${ns.trim().toLowerCase()}:${tag.text.trim().toLowerCase()}`);
                    return (
                      <button
                        key={key}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleAppendTag(tag.namespace, tag.text)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          applied
                            ? 'border-[var(--accent)]/60 bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                        }`}
                      >
                        {excludeNext ? '- ' : '+ '}
                        {tag.namespace ? `${tag.namespace}:${tag.text}` : tag.text}
                      </button>
                    );
                  })}
                  {activeToken.isTyping && tagCandidates.length === 0 && (
                    <span className="text-[11px] text-[var(--fg-muted)]">{t('homeEditor.noTagMatches')}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Filter Flags */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.flagsLabel')}</span>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['newOnly', 'filter.newOnly'],
                  ['favoriteOnly', 'filter.favoriteOnly'],
                  ['hideCompleted', 'filter.hideCompleted'],
                  ['untaggedOnly', 'filter.untaggedOnly'],
                ] as const
              ).map(([field, labelKey]) => {
                const on = Boolean(draft[field]);
                return (
                  <button
                    key={field}
                    type="button"
                    onClick={() => onChange({ ...draft, [field]: !on || undefined })}
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                      on
                        ? 'bg-[var(--accent)] text-white'
                        : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {t(labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sort / Order / Limit */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <label className="col-span-2 block space-y-1 sm:col-span-1">
              <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.sortLabel')}</span>
              <select
                value={draft.sort ?? 'dateAdded'}
                onChange={(e) => onChange({ ...draft, sort: e.target.value as HomeShelfSort })}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-semibold"
              >
                {HOME_SHELF_SORT_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {t(homeSortLabelKey(opt))}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.orderLabel')}</span>
              <select
                value={draft.order ?? 'desc'}
                disabled={isRandomSort}
                onChange={(e) => onChange({ ...draft, order: e.target.value as 'asc' | 'desc' })}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-semibold disabled:opacity-45"
              >
                <option value="desc">{t('homeEditor.orderDesc')}</option>
                <option value="asc">{t('homeEditor.orderAsc')}</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.limitLabel')}</span>
              <select
                value={limit}
                onChange={(e) => onChange({ ...draft, limit: Number(e.target.value) })}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs font-semibold"
              >
                {SHELF_LIMIT_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {formatCount('book', n)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}

      {isContinue && (
        <label className="block space-y-1">
          <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.limitLabel')}</span>
          <select
            value={limit}
            onChange={(e) => onChange({ ...draft, limit: Number(e.target.value) })}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-semibold"
          >
            {SHELF_LIMIT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {formatCount('book', n)}
              </option>
            ))}
          </select>
        </label>
      )}

      {isArtists && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.artistRowsLabel')}</span>
            <select
              value={rowCount}
              onChange={(e) => onChange({ ...draft, rowCount: Number(e.target.value) })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold"
            >
              {ARTIST_ROW_COUNT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {t('homeEditor.artistRowsCount', { count: n })}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.limitPerRowLabel')}</span>
            <select
              value={limit}
              onChange={(e) => onChange({ ...draft, limit: Number(e.target.value) })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold"
            >
              {SHELF_LIMIT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {formatCount('book', n)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
