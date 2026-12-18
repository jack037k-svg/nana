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

export function useTagBrowser(mode: 'tags' | 'artists') {
  const settings = useSettings();
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const [selectedNs, setSelectedNs] = useState<string>(mode === 'artists' ? 'artist' : 'all');
  const [searchParams, setSearchParams] = useSearchParams();
  const tagVisibility: 'visible' | 'hidden' =
    searchParams.get('visibility') === 'hidden' ? 'hidden' : 'visible';
  const setTagVisibility = useCallback(
    (next: 'visible' | 'hidden') => {
      setSearchParams(
        (prev) => {
          const unchanged = next === 'hidden' ? prev.get('visibility') === 'hidden' : prev.get('visibility') === null;
          if (unchanged) return prev;
          const nextParams = new URLSearchParams(prev);
          if (next === 'hidden') {
            nextParams.set('visibility', 'hidden');
          } else {
            nextParams.delete('visibility');
          }
          return nextParams;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );
  const [visibleCount, setVisibleCount] = useState(PREVIEW_CHUNK_SIZE);
  const [randomSeed, setRandomSeed] = useState(() => Math.floor(Math.random() * 0x7fffffff));

  const tagViewMode = settings.tagViewMode;
  const sortBy: TagSortBy = settings.tagSortBy;

  const prevModeRef = useRef(mode);
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    setQuery('');
    setSelectedNs(mode === 'artists' ? 'artist' : 'all');
    setTagVisibility('visible');
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  }, [mode, setTagVisibility]);

  const effectiveNs = mode === 'artists' ? 'artist' : selectedNs;
  const isDetailView = mode === 'artists' || effectiveNs !== 'all';
  const showSortBar = isDetailView && effectiveNs !== 'date_added';

  useEffect(() => {
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  }, [effectiveNs, query, sortBy, tagViewMode, randomSeed, tagVisibility]);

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
    setQuery('');
    setSelectedNs(mode === 'artists' ? 'artist' : 'all');
    setTagVisibility('visible');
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
