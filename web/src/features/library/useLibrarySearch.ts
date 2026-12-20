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
  favoriteonly: boolean;
  untaggedonly: boolean;
  hidecompleted: boolean;
  includehiddentags: boolean;
}

export interface UseLibrarySearchOptions {
  /** Skip querying the list while on the default home view (no category/search/filter). */
  disableDefaultHomeList?: boolean;
}

export function useLibrarySearch(
  mode: 'all' | 'books' | 'history' | 'favorites',
  options?: UseLibrarySearchOptions
) {
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useSettings();

  const categoryParam = searchParams.get('category')?.trim() || undefined;
  const urlQuery = searchParams.get('q') ?? '';
  const includeHiddenParam = searchParams.get('includeHidden') === '1';
  const flagParams = {
    newonly: searchParams.get('newonly') === '1',
    favoriteonly: searchParams.get('favoriteonly') === '1',
    untaggedonly: searchParams.get('untaggedonly') === '1',
    hidecompleted: searchParams.get('hidecompleted') === '1',
  };

  const [randomRoll, setRandomRoll] = useState(0);

  const filterState: LibraryFilterState = useMemo(
    () => ({
      filter: urlQuery,
      sortby:
        mode === 'history'
          ? 'lastread'
          : mode === 'favorites'
            ? settings.favoritesSortBy
            : settings.librarySortBy,
      order:
        mode === 'history'
          ? 'desc'
          : mode === 'favorites'
            ? settings.favoritesSortOrder
            : settings.librarySortOrder,
      newonly: flagParams.newonly,
      favoriteonly: flagParams.favoriteonly,
      untaggedonly: flagParams.untaggedonly,
      hidecompleted: flagParams.hidecompleted,
      includehiddentags: includeHiddenParam,
    }),
    [
      urlQuery,
      includeHiddenParam,
      mode,
      settings.favoritesSortBy,
      settings.favoritesSortOrder,
      settings.librarySortBy,
      settings.librarySortOrder,
      flagParams.newonly,
      flagParams.favoriteonly,
      flagParams.untaggedonly,
      flagParams.hidecompleted,
    ]
  );

  const deferredFilter = useDeferredValue(filterState.filter);
  const normalizedFilter = useMemo(() => normalizeSearchFilter(deferredFilter), [deferredFilter]);

  const effectiveCategory = mode === 'all' || mode === 'books' ? categoryParam : undefined;
  const effectiveFavoriteOnly = mode === 'favorites' || filterState.favoriteonly;
  const isRandomSort = filterState.sortby === 'random';

  const hasActiveSearchOrFilter =
    Boolean(filterState.filter.trim()) ||
    filterState.newonly ||
    filterState.favoriteonly ||
    filterState.untaggedonly ||
    filterState.hidecompleted ||
    filterState.includehiddentags;

  const shouldEnableQuery = !(
    options?.disableDefaultHomeList &&
    mode === 'all' &&
    !effectiveCategory &&
    !hasActiveSearchOrFilter
  );

  const query = useInfiniteQuery({
    queryKey: queryKeys.librarySearch({
      mode,
      category: effectiveCategory ?? '',
      filter: normalizedFilter,
      sortby: filterState.sortby,
      orderOrRoll: isRandomSort ? randomRoll : filterState.order,
      newonly: filterState.newonly,
      favoriteonly: effectiveFavoriteOnly,
      untaggedonly: filterState.untaggedonly,
      hidecompleted: filterState.hidecompleted,
      includehiddentags: filterState.includehiddentags,
    }),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (isRandomSort) {
        const rand = await api.searchRandom({
          count: RANDOM_PAGE_SIZE,
          category: effectiveCategory || undefined,
          filter: normalizedFilter || undefined,
          newonly: filterState.newonly,
          favoriteonly: effectiveFavoriteOnly,
          untaggedonly: filterState.untaggedonly,
          hidecompleted: filterState.hidecompleted,
          includehiddentags: filterState.includehiddentags,
        });
        return {
          items: rand.items,
          total: rand.total,
          offset: 0,
          limit: rand.items.length,
        };
      }
      return api.search({
        category: effectiveCategory || undefined,
        filter: normalizedFilter || undefined,
        start: pageParam,
        sortby: filterState.sortby,
        order: filterState.order,
        newonly: filterState.newonly,
        favoriteonly: effectiveFavoriteOnly,
        untaggedonly: filterState.untaggedonly,
        hidecompleted: filterState.hidecompleted,
        includehiddentags: filterState.includehiddentags,
      });
    },
    getNextPageParam: (lastPage, allPages) => {
      if (isRandomSort) {
        if (lastPage.items.length < RANDOM_PAGE_SIZE) return undefined;
        if (allPages.length > 1) {
          const priorIds = new Set<string>();
          for (let i = 0; i < allPages.length - 1; i++) {
            for (const item of allPages[i].items) priorIds.add(item.id);
          }
          const addedNew = lastPage.items.some((item) => !priorIds.has(item.id));
          if (!addedNew) return undefined;
        }
        return allPages.length;
      }

      if (lastPage.items.length === 0) return undefined;
      if (mode === 'history' && lastPage.items.some((a) => a.lastReadTime <= 0)) {
        return undefined;
      }
      const loadedRaw = allPages.reduce((sum, p) => sum + p.items.length, 0);
      if (loadedRaw >= lastPage.total) return undefined;
      return loadedRaw;
    },
    enabled: shouldEnableQuery,
    staleTime: isRandomSort ? 5 * 60_000 : 30_000,
  });

  const firstPage = query.data?.pages[0];
  const rawLoadedCount = useMemo(
    () => (query.data?.pages ?? []).reduce((sum, p) => sum + p.items.length, 0),
    [query.data]
  );

  const archives = useMemo(
    () =>
      flattenUniqueById(
        query.data?.pages,
        (page) => page.items,
        mode === 'history' ? (item) => item.lastReadTime > 0 : undefined
      ),
    [query.data, mode]
  );

  const knownFilteredTotal =
    !isRandomSort && mode !== 'history' && firstPage ? firstPage.total : undefined;

  const handleFilterChange = useCallback(
    (patch: Partial<LibraryFilterState>) => {
      const urlPatches: Array<[string, boolean, string]> = [];
      if ('filter' in patch) {
        urlPatches.push(['q', Boolean(patch.filter), patch.filter ?? '']);
      }
      if ('includehiddentags' in patch) {
        urlPatches.push(['includeHidden', Boolean(patch.includehiddentags), '1']);
      }
      for (const key of ['newonly', 'favoriteonly', 'untaggedonly', 'hidecompleted'] as const) {
        if (key in patch) {
          urlPatches.push([key, Boolean(patch[key]), '1']);
        }
      }
      if (urlPatches.length > 0) {
        const nextParams = new URLSearchParams(searchParams);
        for (const [name, enabled, value] of urlPatches) {
          if (enabled) nextParams.set(name, value);
          else nextParams.delete(name);
        }
        setSearchParams(nextParams, { replace: true });
      }
      if ('sortby' in patch || 'order' in patch) {
        if (mode === 'favorites') {
          updateSettings({
            favoritesSortBy: patch.sortby ?? filterState.sortby,
            favoritesSortOrder: patch.order ?? filterState.order,
          });
        } else if (mode !== 'history') {
          updateSettings({
            librarySortBy: patch.sortby ?? filterState.sortby,
            librarySortOrder: patch.order ?? filterState.order,
          });
        }
      }
    },
    [filterState.order, filterState.sortby, mode, searchParams, setSearchParams]
  );

  const selectCategory = useCallback(
    (name: string | null) => {
      const next = new URLSearchParams(searchParams);
      if (name) {
        next.set('category', name);
      } else {
        next.delete('category');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const handleResetView = useCallback(() => {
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
      favoriteonly: effectiveFavoriteOnly,
      untaggedonly: filterState.untaggedonly,
      hidecompleted: filterState.hidecompleted,
      includehiddentags: filterState.includehiddentags,
      nextStart: rawLoadedCount,
      total: firstPage?.total ?? rawLoadedCount,
      historyOnly: mode === 'history',
    };
  };

  return {
    categoryParam,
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
    selectCategory,
    handleResetView,
    buildContinuation,
  };
}
