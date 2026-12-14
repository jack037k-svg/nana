import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { flattenUniqueById } from '@/lib/pagination';
import { normalizeSearchFilter } from '@/lib/searchQuery';
import { queryKeys } from '@/queries/keys';
import type { ReadingQueueContinuation } from '@/stores/readingQueue';
import { updateSettings, useSettings, type LibrarySortBy, type SortOrder } from '@/stores/settings';

export const RANDOM_PAGE_SIZE = 60;

export interface LibraryFilterState {
  filter: string;
  sortby: LibrarySortBy;
  order: SortOrder;
  newonly: boolean;
  untaggedonly: boolean;
  hidecompleted: boolean;
}

export function useLibrarySearch(mode: 'all' | 'history' | 'favorites', bookmarkCategoryId: string) {
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useSettings();

  const categoryParam = searchParams.get('category') ?? undefined;
  const categoryNameParam = searchParams.get('categoryName') ?? undefined;
  const urlQuery = searchParams.get('q') ?? '';

  const [randomRoll, setRandomRoll] = useState(0);
  const [flags, setFlags] = useState({
    newonly: false,
    untaggedonly: false,
    hidecompleted: false,
  });

  const filterState: LibraryFilterState = useMemo(
    () => ({
      filter: urlQuery,
      sortby: mode === 'history' ? 'lastread' : settings.librarySortBy,
      order: mode === 'history' ? 'desc' : settings.librarySortOrder,
      ...flags,
    }),
    [urlQuery, mode, settings.librarySortBy, settings.librarySortOrder, flags]
  );

  const deferredFilter = useDeferredValue(filterState.filter);
  const normalizedFilter = useMemo(() => normalizeSearchFilter(deferredFilter), [deferredFilter]);

  const effectiveCategory = mode === 'favorites' ? bookmarkCategoryId : categoryParam;
  const isRandomSort = filterState.sortby === 'random';

  const query = useInfiniteQuery({
    queryKey: queryKeys.librarySearch({
      mode,
      category: effectiveCategory ?? '',
      filter: normalizedFilter,
      sortby: filterState.sortby,
      orderOrRoll: isRandomSort ? randomRoll : filterState.order,
      newonly: filterState.newonly,
      untaggedonly: filterState.untaggedonly,
      hidecompleted: filterState.hidecompleted,
      groupByTanks: settings.groupByTanks,
    }),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (isRandomSort) {
        const rand = await api.searchRandom({
          count: RANDOM_PAGE_SIZE,
          category: effectiveCategory || undefined,
          filter: normalizedFilter || undefined,
          newonly: filterState.newonly,
          untaggedonly: filterState.untaggedonly,
          hidecompleted: filterState.hidecompleted,
          groupby_tanks: settings.groupByTanks,
        });
        return {
          data: rand.data,
          recordsFiltered: rand.data.length < RANDOM_PAGE_SIZE ? rand.data.length : -1,
          recordsTotal: rand.recordsTotal,
        };
      }
      return api.search({
        category: effectiveCategory || undefined,
        filter: normalizedFilter || undefined,
        start: pageParam,
        sortby: filterState.sortby,
        order: filterState.order,
        newonly: filterState.newonly,
        untaggedonly: filterState.untaggedonly,
        hidecompleted: filterState.hidecompleted,
        groupby_tanks: settings.groupByTanks,
      });
    },
    getNextPageParam: (lastPage, allPages) => {
      if (isRandomSort) {
        if (lastPage.data.length < RANDOM_PAGE_SIZE) return undefined;
        if (allPages.length > 1) {
          const priorIds = new Set<string>();
          for (let i = 0; i < allPages.length - 1; i++) {
            for (const item of allPages[i].data) priorIds.add(item.id);
          }
          const addedNew = lastPage.data.some((item) => !priorIds.has(item.id));
          if (!addedNew) return undefined;
        }
        return allPages.length;
      }

      if (lastPage.data.length === 0) return undefined;
      if (mode === 'history' && lastPage.data.some((a) => a.lastReadTime <= 0)) {
        return undefined;
      }
      const loadedRaw = allPages.reduce((sum, p) => sum + p.data.length, 0);
      if (loadedRaw >= lastPage.recordsFiltered) return undefined;
      return loadedRaw;
    },
    enabled: mode !== 'favorites' || Boolean(bookmarkCategoryId),
    staleTime: isRandomSort ? 5 * 60_000 : 30_000,
  });

  const firstPage = query.data?.pages[0];
  const rawLoadedCount = useMemo(
    () => (query.data?.pages ?? []).reduce((sum, p) => sum + p.data.length, 0),
    [query.data]
  );

  const archives = useMemo(
    () =>
      flattenUniqueById(
        query.data?.pages,
        (page) => page.data,
        mode === 'history' ? (item) => item.lastReadTime > 0 : undefined
      ),
    [query.data, mode]
  );

  const hasActiveSearchOrFilter =
    Boolean(filterState.filter.trim()) ||
    filterState.newonly ||
    filterState.untaggedonly ||
    filterState.hidecompleted;

  const knownFilteredTotal =
    !isRandomSort && mode !== 'history' && firstPage && firstPage.recordsFiltered >= 0
      ? firstPage.recordsFiltered
      : undefined;

  const handleFilterChange = useCallback(
    (patch: Partial<LibraryFilterState>) => {
      if ('filter' in patch) {
        const nextParams = new URLSearchParams(searchParams);
        if (patch.filter) nextParams.set('q', patch.filter);
        else nextParams.delete('q');
        setSearchParams(nextParams, { replace: true });
      }
      if (mode !== 'history' && ('sortby' in patch || 'order' in patch)) {
        updateSettings({
          librarySortBy: patch.sortby ?? filterState.sortby,
          librarySortOrder: patch.order ?? filterState.order,
        });
      }
      if ('newonly' in patch || 'untaggedonly' in patch || 'hidecompleted' in patch) {
        setFlags((prev) => ({
          newonly: patch.newonly ?? prev.newonly,
          untaggedonly: patch.untaggedonly ?? prev.untaggedonly,
          hidecompleted: patch.hidecompleted ?? prev.hidecompleted,
        }));
      }
    },
    [filterState.order, filterState.sortby, mode, searchParams, setSearchParams]
  );

  const handleResetView = useCallback(() => {
    setFlags({ newonly: false, untaggedonly: false, hidecompleted: false });
    if (searchParams.toString()) {
      setSearchParams(new URLSearchParams(), { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const buildContinuation = (): ReadingQueueContinuation | undefined => {
    if (isRandomSort || !query.hasNextPage) return undefined;
    return {
      category: effectiveCategory || undefined,
      filter: normalizedFilter || undefined,
      sortby: filterState.sortby,
      order: filterState.order,
      newonly: filterState.newonly,
      untaggedonly: filterState.untaggedonly,
      hidecompleted: filterState.hidecompleted,
      groupby_tanks: settings.groupByTanks,
      nextStart: rawLoadedCount,
      recordsFiltered: firstPage?.recordsFiltered ?? rawLoadedCount,
      historyOnly: mode === 'history',
    };
  };

  return {
    categoryParam,
    categoryNameParam,
    effectiveCategory,
    filterState,
    isRandomSort,
    firstPage,
    archives,
    hasActiveSearchOrFilter,
    knownFilteredTotal,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: query.fetchNextPage,
    error: query.error,
    rerollRandom: () => setRandomRoll((r) => r + 1),
    handleFilterChange,
    handleResetView,
    clearCategoryFilter: () => {
      const next = new URLSearchParams(searchParams);
      next.delete('category');
      next.delete('categoryName');
      setSearchParams(next, { replace: true });
    },
    buildContinuation,
  };
}
