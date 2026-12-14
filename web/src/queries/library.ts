import { useCallback, useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Tankoubon, TankoubonListResponse } from '@/api/types';
import { useI18n, type MessageKey } from '@/i18n';
import { useJobs } from '@/stores/jobs';
import { queryKeys } from './keys';

export function useServerInfo() {
  return useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: api.getInfo,
    staleTime: 60_000,
  });
}

export function useCategories(enabled = true) {
  return useQuery({
    queryKey: queryKeys.categories,
    queryFn: api.getCategories,
    staleTime: 60_000,
    enabled,
  });
}

export function useBookmarkLink(enabled = true) {
  return useQuery({
    queryKey: queryKeys.bookmarkLink,
    queryFn: api.getBookmarkLink,
    staleTime: 60_000,
    enabled,
  });
}

export function useTagStats(enabled = true) {
  return useQuery({
    queryKey: queryKeys.tagStats,
    queryFn: () => api.getTagStats(1),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useContinueReading(enabled = true) {
  return useQuery({
    queryKey: queryKeys.continueReading,
    queryFn: () => api.search({ start: 0, sortby: 'lastread', order: 'desc', groupby_tanks: false }),
    staleTime: 30_000,
    enabled,
  });
}

export function useTankoubonsInfinite(enabled = true) {
  const query = useInfiniteQuery<
    TankoubonListResponse,
    Error,
    { pages: TankoubonListResponse[]; pageParams: number[] },
    readonly unknown[],
    number
  >({
    queryKey: queryKeys.tankoubons,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.getTankoubons(pageParam),
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.result.length === 0) return undefined;
      const loaded = allPages.reduce((sum, p) => sum + p.result.length, 0);
      if (loaded >= lastPage.filtered) return undefined;
      return allPages.length;
    },
    enabled,
  });

  const tanks = useMemo(() => {
    const seen = new Set<string>();
    const merged: Tankoubon[] = [];
    for (const p of query.data?.pages ?? []) {
      for (const t of p.result) {
        if (seen.has(t.id)) continue;
        seen.add(t.id);
        merged.push(t);
      }
    }
    return merged;
  }, [query.data]);

  const totalCount = query.data?.pages[0]?.filtered ?? tanks.length;

  return {
    ...query,
    tanks,
    totalCount,
  };
}

export function useBookmarkToggle(enabled = true) {
  const queryClient = useQueryClient();
  const { notify } = useJobs();
  const { t, translateError } = useI18n();
  const { data: bookmarkLink } = useBookmarkLink(enabled);
  const { data: categories = [] } = useCategories(enabled);

  const bookmarkCategoryId = bookmarkLink?.category_id || '';

  const bookmarkedIds = useMemo(() => {
    const cat = categories.find((c) => c.id === bookmarkCategoryId);
    return new Set(cat?.archives ?? []);
  }, [categories, bookmarkCategoryId]);

  const toggleBookmark = useCallback(
    async (archiveId: string, missingMessageKey?: MessageKey): Promise<boolean> => {
      if (!bookmarkCategoryId) {
        notify(t(missingMessageKey ?? 'bookmark.missingDefault'), 'info');
        return false;
      }
      const currentlyBookmarked = bookmarkedIds.has(archiveId);
      try {
        if (currentlyBookmarked) {
          await api.removeArchiveFromCategory(bookmarkCategoryId, archiveId);
        } else {
          await api.addArchiveToCategory(bookmarkCategoryId, archiveId);
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.categories }),
          queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
          queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) }),
        ]);
        notify(
          t(currentlyBookmarked ? 'bookmark.removed' : 'bookmark.added'),
          currentlyBookmarked ? 'info' : 'success'
        );
        return true;
      } catch (err) {
        notify(translateError(err, 'bookmark.failed'), 'error');
        return false;
      }
    },
    [bookmarkCategoryId, bookmarkedIds, notify, queryClient, t, translateError]
  );

  return {
    bookmarkCategoryId,
    bookmarkedIds,
    isBookmarked: (archiveId: string) => bookmarkedIds.has(archiveId),
    toggleBookmark,
  };
}

export function useRescanLibrary() {
  const queryClient = useQueryClient();
  const { notify, trackJob } = useJobs();
  const { t, translateError } = useI18n();
  const [rescanning, setRescanning] = useState(false);

  const rescan = useCallback(
    async (successMessageKey: MessageKey = 'library.rescanned') => {
      if (rescanning) return;
      setRescanning(true);
      try {
        const res = await api.scanLibrary();
        if (res.job) {
          trackJob(res.job, 'job.libraryScan', () => queryClient.invalidateQueries());
        } else {
          await queryClient.invalidateQueries();
        }
        notify(t(successMessageKey), 'success');
      } catch (err) {
        notify(translateError(err, 'library.rescanFailed'), 'error');
      } finally {
        setRescanning(false);
      }
    },
    [notify, queryClient, rescanning, t, trackJob, translateError]
  );

  return { rescan, rescanning };
}
