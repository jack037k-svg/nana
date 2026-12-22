import { useLayoutEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { queryKeys } from '@/queries/keys';
import { ensureAdjacentCommitted, peekAdjacentIdsFromQueue } from '@/stores/readingQueue';
import { fetchContinuationPage, fetchRandomArchives } from './adjacentArchiveFetchers';

export interface EpisodePreview {
  /** Adjacent archive id, once committed into the reading queue. */
  id?: string;
  /** Archive title, once fetched. Undefined while loading or on failure. */
  title?: string;
  /** True while the title for a known id is still being fetched (or the id is pending). */
  titleLoading: boolean;
  /** True while this side's neighbour is being resolved/committed. */
  pending: boolean;
}

interface AdjacentEpisodePreviews {
  prev: EpisodePreview;
  next: EpisodePreview;
}

interface AdjacentIdState {
  forId: string;
  prevId?: string;
  nextId?: string;
  ensuring: boolean;
}

/**
 * Previews for the end-page overlay's prev/next buttons.
 *
 * When the overlay opens (`edge` set), any neighbour not yet in the reading
 * queue is committed up front via `ensureAdjacentCommitted` (queued →
 * continuation → random, same order as click-time navigation), so the
 * displayed thumbnail/title is the actual destination. Committed neighbours
 * stay stable across dismiss/reopen. Titles are fetched on demand through
 * the shared `archiveDetail` query cache.
 */
export function useAdjacentEpisodePreviews(
  currentId: string,
  edge: 'start' | 'end' | null
): AdjacentEpisodePreviews {
  const [state, setState] = useState<AdjacentIdState>({
    forId: currentId,
    ensuring: false,
  });

  useLayoutEffect(() => {
    if (!edge) return;

    let cancelled = false;
    const initial = peekAdjacentIdsFromQueue(currentId);
    const ensuring = !initial.prevId || !initial.nextId;
    queueMicrotask(() => {
      if (!cancelled) {
        setState({
          forId: currentId,
          prevId: initial.prevId,
          nextId: initial.nextId,
          ensuring,
        });
      }
    });

    if (ensuring) {
      ensureAdjacentCommitted(currentId, {
        fetchRandom: fetchRandomArchives,
        fetchNextPage: fetchContinuationPage,
        priorityDir: edge === 'start' ? 'prev' : 'next',
      })
        .then((final) => {
          if (!cancelled) {
            setState({
              forId: currentId,
              prevId: final.prevId,
              nextId: final.nextId,
              ensuring: false,
            });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setState((s) => (s.forId === currentId ? { ...s, ensuring: false } : s));
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [currentId, edge]);

  const applicable = state.forId === currentId;
  const prevId = applicable ? state.prevId : undefined;
  const nextId = applicable ? state.nextId : undefined;
  const ensuring = applicable ? state.ensuring : false;
  const enabled = edge !== null;

  const prevQuery = useQuery({
    queryKey: queryKeys.archiveDetail(prevId ?? ''),
    queryFn: () => api.getArchive(prevId as string),
    enabled: enabled && Boolean(prevId),
  });
  const nextQuery = useQuery({
    queryKey: queryKeys.archiveDetail(nextId ?? ''),
    queryFn: () => api.getArchive(nextId as string),
    enabled: enabled && Boolean(nextId),
  });

  const prevPending = ensuring && !prevId;
  const nextPending = ensuring && !nextId;

  return {
    prev: {
      id: prevId,
      title: prevQuery.data?.title,
      titleLoading: prevPending || (enabled && Boolean(prevId) && prevQuery.isPending),
      pending: prevPending,
    },
    next: {
      id: nextId,
      title: nextQuery.data?.title,
      titleLoading: nextPending || (enabled && Boolean(nextId) && nextQuery.isPending),
      pending: nextPending,
    },
  };
}
