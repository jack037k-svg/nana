import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { queryKeys } from '@/queries/keys';
import { peekAdjacentIdsFromQueue } from '@/stores/readingQueue';

export interface EpisodePreview {
  /** Adjacent archive id, only when already known from the reading queue. */
  id?: string;
  /** Archive title, once fetched. Undefined while loading or on failure. */
  title?: string;
  /** True while the title for a known id is still being fetched. */
  titleLoading: boolean;
}

interface AdjacentEpisodePreviews {
  prev: EpisodePreview;
  next: EpisodePreview;
}

/**
 * Display-only previews for the end-page overlay's prev/next buttons.
 *
 * Neighbour ids are peeked from the reading queue (no index commit, no
 * continuation fetch, no random fallback), so a side without a queued
 * neighbour simply has no id. Titles are fetched on demand through the
 * shared `archiveDetail` query cache; the cover thumbnail URL can be built
 * from the id alone and starts loading in parallel.
 *
 * Ids are snapshotted when `enabled` turns true (overlay opened) and stay
 * stable while it remains open.
 */
export function useAdjacentEpisodePreviews(
  currentId: string,
  enabled: boolean
): AdjacentEpisodePreviews {
  const ids = useMemo(
    () => (enabled ? peekAdjacentIdsFromQueue(currentId) : {}),
    [currentId, enabled]
  );

  const prevQuery = useQuery({
    queryKey: queryKeys.archiveDetail(ids.prevId ?? ''),
    queryFn: () => api.getArchive(ids.prevId as string),
    enabled: enabled && Boolean(ids.prevId),
  });
  const nextQuery = useQuery({
    queryKey: queryKeys.archiveDetail(ids.nextId ?? ''),
    queryFn: () => api.getArchive(ids.nextId as string),
    enabled: enabled && Boolean(ids.nextId),
  });

  return {
    prev: {
      id: ids.prevId,
      title: prevQuery.data?.title,
      titleLoading: enabled && Boolean(ids.prevId) && prevQuery.isPending,
    },
    next: {
      id: ids.nextId,
      title: nextQuery.data?.title,
      titleLoading: enabled && Boolean(ids.nextId) && nextQuery.isPending,
    },
  };
}
