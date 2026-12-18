import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQueries } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { TagPreviewEntry, TagStat } from '@/api/types';
import { compareStrings, useLocale } from '@/i18n';
import { createSeededRng, shuffleArray } from '@/lib/random';
import {
  findDuplicateDateDays,
  formatTagDisplayText,
  formatTagQuery,
  groupTagStatsByNamespace,
} from '@/lib/tags';
import { queryKeys } from '@/queries/keys';
import { useTagStats } from '@/queries/library';
import { updateSettings, useSettings, type TagSortBy, type TagViewMode } from '@/stores/settings';

export interface DisplayTagItem {
  stat: TagStat;
  tagQuery: string;
  displayLabel: string;
}

export const PREVIEW_CHUNK_SIZE = 16;
export const MAX_WORKS_PER_ROW = 12;

export const VIEW_MODE_CYCLE: TagViewMode[] = ['single', 'mosaic', 'rows'];

const TAG_VIEW_STORAGE_PREFIX = 'nana.tagview.v1:';

interface SavedTagView {
  visibleCount?: number;
  randomSeed?: number;
}

function positiveIntOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

function readSavedTagView(mode: 'tags' | 'artists'): SavedTagView {
  try {
    const raw = sessionStorage.getItem(`${TAG_VIEW_STORAGE_PREFIX}${mode}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<SavedTagView>;
    return {
      visibleCount: positiveIntOrUndefined(parsed.visibleCount),
      randomSeed: positiveIntOrUndefined(parsed.randomSeed),
    };
  } catch {
    return {};
  }
}

function saveTagView(mode: 'tags' | 'artists', view: Required<SavedTagView>) {
  try {
    sessionStorage.setItem(`${TAG_VIEW_STORAGE_PREFIX}${mode}`, JSON.stringify(view));
  } catch {
    // Ignore storage errors (private mode, quota).
  }
}

export function useTagBrowser(mode: 'tags' | 'artists') {
  const settings = useSettings();
  const locale = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const updateTagParams = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      setSearchParams(
        (prev) => {
          const nextParams = new URLSearchParams(prev);
          mutate(nextParams);
          return nextParams.toString() === prev.toString() ? prev : nextParams;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const query = searchParams.get('q') ?? '';
  const setQuery = useCallback(
    (next: string) => {
      updateTagParams((params) => {
        if (next) params.set('q', next);
        else params.delete('q');
      });
    },
    [updateTagParams]
  );

  const tagVisibility: 'visible' | 'hidden' =
    searchParams.get('visibility') === 'hidden' ? 'hidden' : 'visible';
  const setTagVisibility = useCallback(
    (next: 'visible' | 'hidden') => {
      updateTagParams((params) => {
        if (next === 'hidden') params.set('visibility', 'hidden');
        else params.delete('visibility');
      });
    },
    [updateTagParams]
  );

  const rawNs = searchParams.get('ns') ?? 'all';
  const setSelectedNs = useCallback(
    (next: string) => {
      if (mode === 'artists') return;
      updateTagParams((params) => {
        if (next === 'all') params.delete('ns');
        else params.set('ns', next);
      });
    },
    [mode, updateTagParams]
  );

  const clearTagViewParams = useCallback(() => {
    updateTagParams((params) => {
      params.delete('visibility');
      params.delete('ns');
      params.delete('q');
    });
  }, [updateTagParams]);

  const [savedView] = useState(() => readSavedTagView(mode));
  const [visibleCount, setVisibleCount] = useState(
    () => savedView.visibleCount ?? PREVIEW_CHUNK_SIZE
  );
  const [randomSeed, setRandomSeed] = useState(
    () => savedView.randomSeed ?? Math.floor(Math.random() * 0x7fffffff)
  );

  useEffect(() => {
    saveTagView(mode, { visibleCount, randomSeed });
  }, [mode, visibleCount, randomSeed]);

  const tagViewMode = settings.tagViewMode;
  const sortBy: TagSortBy = settings.tagSortBy;

  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    clearTagViewParams();
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  }, [mode, clearTagViewParams]);

  const { data: allStats = [], isLoading } = useTagStats(true, true);
  const stats = useMemo(
    () => allStats.filter((s) => (tagVisibility === 'hidden' ? !!s.hidden : !s.hidden)),
    [allStats, tagVisibility]
  );

  const groups = useMemo(() => {
    const all = groupTagStatsByNamespace(stats, locale);
    return mode === 'artists'
      ? all.filter((g) => g.namespace === 'artist')
      : all.filter((g) => g.namespace !== 'artist');
  }, [stats, mode, locale]);

  const knownNamespaces = useMemo(
    () => new Set(groups.map((g) => g.namespace)),
    [groups]
  );
  // Fall back to the directory when `ns` names nothing under the current
  // visibility tab (or was hand-edited). While stats are loading the spinner
  // covers the transition, so the raw value is kept until then.
  const selectedNs =
    mode === 'artists'
      ? 'artist'
      : rawNs === 'all' || isLoading || knownNamespaces.has(rawNs)
        ? rawNs
        : 'all';
  const effectiveNs = mode === 'artists' ? 'artist' : selectedNs;
  const isDetailView = mode === 'artists' || effectiveNs !== 'all';
  const showSortBar = isDetailView && effectiveNs !== 'date_added';

  // Skip the mount run so a session-restored visibleCount survives; the raw
  // `ns` param (not the validated value) drives resets so the
  // loading→loaded fallback flip does not clobber it.
  const skipCountResetRef = useRef(true);
  useEffect(() => {
    if (skipCountResetRef.current) {
      skipCountResetRef.current = false;
      return;
    }
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  }, [rawNs, query, sortBy, tagViewMode, randomSeed, tagVisibility]);

  const preparedGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .filter((g) => effectiveNs === 'all' || g.namespace === effectiveNs)
      .map((g) => {
        const dupes = g.namespace === 'date_added' ? findDuplicateDateDays(g.tags) : undefined;
        let items: DisplayTagItem[] = g.tags.map((stat) => ({
          stat,
          tagQuery: formatTagQuery(stat.namespace, stat.text),
          displayLabel: formatTagDisplayText(g.namespace, stat.text, dupes),
        }));

        if (q) {
          items = items.filter((item) => {
            const rawFull = `${item.stat.namespace ?? ''}:${item.stat.text}`.toLowerCase();
            const displayFull = `${item.stat.namespace ?? ''}:${item.displayLabel}`.toLowerCase();
            return rawFull.includes(q) || displayFull.includes(q);
          });
        }

        if (g.namespace !== 'date_added' && isDetailView) {
          if (sortBy === 'name') {
            items = [...items].sort((a, b) => compareStrings(a.displayLabel, b.displayLabel, locale));
          } else if (sortBy === 'random') {
            items = shuffleArray(items, createSeededRng(randomSeed));
          } else {
            items = [...items].sort(
              (a, b) => b.stat.count - a.stat.count || compareStrings(a.displayLabel, b.displayLabel, locale)
            );
          }
        }

        return { namespace: g.namespace, items };
      })
      .filter((g) => g.items.length > 0);
  }, [groups, query, effectiveNs, isDetailView, sortBy, randomSeed, locale]);

  const activeGroup = isDetailView ? preparedGroups[0] ?? null : null;
  const visibleItems = useMemo(
    () => (activeGroup ? activeGroup.items.slice(0, visibleCount) : []),
    [activeGroup, visibleCount]
  );

  const previewLimit = tagViewMode === 'single' ? 1 : tagViewMode === 'mosaic' ? 4 : MAX_WORKS_PER_ROW;

  const previewChunks = useMemo(() => {
    if (!isDetailView || visibleItems.length === 0) return [] as string[][];
    const chunks: string[][] = [];
    for (let i = 0; i < visibleItems.length; i += PREVIEW_CHUNK_SIZE) {
      chunks.push(visibleItems.slice(i, i + PREVIEW_CHUNK_SIZE).map((it) => it.tagQuery));
    }
    return chunks;
  }, [isDetailView, visibleItems]);

  const previewQueryResults = useQueries({
    queries: previewChunks.map((chunk) => ({
      queryKey: queryKeys.tagPreviews(previewLimit, chunk, tagVisibility === 'hidden'),
      queryFn: () => api.getTagPreviews(chunk, previewLimit, tagVisibility === 'hidden'),
      staleTime: 5 * 60_000,
    })),
  });

  const { previewMap, loadingTagQueries } = useMemo(() => {
    const map = new Map<string, TagPreviewEntry>();
    const loadingSet = new Set<string>();
    previewChunks.forEach((chunk, idx) => {
      const res = previewQueryResults[idx];
      if (res?.data?.previews) {
        for (const [k, v] of Object.entries(res.data.previews)) {
          map.set(k, v);
        }
      } else if (res?.isLoading || res?.isFetching) {
        for (const q of chunk) loadingSet.add(q);
      }
    });
    return { previewMap: map, loadingTagQueries: loadingSet };
  }, [previewChunks, previewQueryResults]);

  const hasMoreItems = Boolean(activeGroup && activeGroup.items.length > visibleCount);

  const cycleViewMode = () => {
    const idx = VIEW_MODE_CYCLE.indexOf(tagViewMode);
    updateSettings({ tagViewMode: VIEW_MODE_CYCLE[(idx + 1) % VIEW_MODE_CYCLE.length] });
  };

  const selectSort = (next: TagSortBy) => {
    updateSettings({ tagSortBy: next });
    if (next === 'random' && sortBy === 'random') {
      setRandomSeed((s) => s + 1);
    }
  };

  const loadMore = () => setVisibleCount((c) => c + PREVIEW_CHUNK_SIZE);

  const resetView = () => {
    clearTagViewParams();
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  };

  return {
    query,
    setQuery,
    selectedNs,
    setSelectedNs,
    tagVisibility,
    setTagVisibility,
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
    rerollRandom: () => setRandomSeed((s) => s + 1),
    loadMore,
    resetView,
  };
}
