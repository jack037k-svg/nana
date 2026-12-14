import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive, SearchResponse } from '@/api/types';
import { normalizeSearchFilter } from '@/lib/searchQuery';
import { queryKeys } from '@/queries/keys';
import type { ReadingQueueContinuation } from '@/stores/readingQueue';
import { updateSettings, useSettings, type LibrarySortBy } from '@/stores/settings';

export const RANDOM_PAGE_SIZE = 60;

export interface LibraryFilterState {
  filter: string;
  sortby: string;
  order: 'asc' | 'desc';
  newonly: boolean;
  untaggedonly: boolean;
  hidecompleted: boolean;
}

export function useLibrarySearch(mode: 'all' | 'history' | 'favorites', bookmarkCategoryId: string) {
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useSettings();

  const categoryParam = searchParams.get('category') ?? undefined;
  const categoryNameParam = searchParams.get('categoryName') ?? undefined;

  const [randomRoll, setRandomRoll] = useState(0);
  const [filterState, setFilterState] = useState<LibraryFilterState>(() => ({
    filter: searchParams.get('q') ?? '',
    sortby: mode === 'history' ? 'lastread' : settings.librarySortBy,
    order: mode === 'history' ? 'desc' : settings.librarySortOrder,
    newonly: false,
    untaggedonly: false,
    hidecompleted: false,
  }));

  useEffect(() => {
    setFilterState((prev) => {
      const nextSort = mode === 'history' ? 'lastread' : settings.librarySortBy;
      const nextOrder = mode === 'history' ? 'desc' : settings.librarySortOrder;
      if (prev.sortby === nextSort && prev.order === nextOrder) return prev;
      return { ...prev, sortby: nextSort, order: nextOrder };
    });
  }, [mode, settings.librarySortBy, settings.librarySortOrder]);

  const urlQuery = searchParams.get('q') ?? '';
  useEffect(() => {
    setFilterState((prev) => (prev.filter === urlQuery ? prev : { ...prev, filter: urlQuery }));
  }, [urlQuery]);

  const deferredFilter = useDeferredValue(filterState.filter);
  const normalizedFilter = useMemo(() => normalizeSearchFilter(deferredFilter), [deferredFilter]);

  const effectiveCategory = mode === 'favorites' ? bookmarkCategoryId : categoryParam;
  const isRandomSort = filterState.sortby === 'random';

  const query = useInfiniteQuery<
    SearchResponse,
    Error,
    { pages: SearchResponse[]; pageParams: number[] },
    readonly unknown[],
    number
  >({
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
      if (lastPage.initializing) return undefined;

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
    refetchInterval: (q) => (q.state.data?.pages[0]?.initializing ? 2000 : false),
  });

  const firstPage = query.data?.pages[0];
  const rawLoadedCount = useMemo(
    () => (query.data?.pages ?? []).reduce((sum, p) => sum + p.data.length, 0),
    [query.data]
  );

  const archives = useMemo(() => {
    const seen = new Set<string>();
    const merged: Archive[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.data) {
        if (mode === 'history' && item.lastReadTime <= 0) continue;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        merged.push(item);
      }
    }
    return merged;
  }, [query.data, mode]);

  const hasActiveSearchOrFilter =
    Boolean(filterState.filter.trim()) ||
    filterState.newonly ||
    filterState.untaggedonly ||
    filterState.hidecompleted;

  const knownFilteredTotal =
    !isRandomSort && mode !== 'history' && firstPage && firstPage.recordsFiltered >= 0
      ? firstPage.recordsFiltered
      : undefined;

  const handleFilterChange = (patch: Partial<LibraryFilterState>) => {
    setFilterState((prev) => {
      const next = { ...prev, ...patch };
      if ('filter' in patch) {
        const nextParams = new URLSearchParams(searchParams);
        if (next.filter) nextParams.set('q', next.filter);
        else nextParams.delete('q');
        setSearchParams(nextParams, { replace: true });
      }
      if (mode !== 'history' && ('sortby' in patch || 'order' in patch)) {
        updateSettings({
          librarySortBy: next.sortby as LibrarySortBy,
          librarySortOrder: next.order,
        });
      }
      return next;
    });
  };

  const handleResetView = () => {
    setFilterState((prev) => ({
      ...prev,
      filter: '',
      newonly: false,
      untaggedonly: false,
      hidecompleted: false,
    }));
    if (searchParams.toString()) {
      setSearchParams(new URLSearchParams(), { replace: true });
    }
  };

  const buildContinuation = (): ReadingQueueContinuation | undefined => {
    if (isRandomSort || !query.hasNextPage || !firstPage || firstPage.recordsFiltered <= rawLoadedCount) {
      return undefined;
    }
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
      recordsFiltered: firstPage.recordsFiltered,
      historyOnly: mode === 'history',
    };
  };

  return {
    ...query,
    categoryNameParam,
    effectiveCategory,
    filterState,
    isRandomSort,
    firstPage,
    archives,
    hasActiveSearchOrFilter,
    knownFilteredTotal,
    rerollRandom: () => setRandomRoll((r) => r + 1),
    handleFilterChange,
    handleResetView,
    buildContinuation,
  };
}
