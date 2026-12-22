import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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
  searchKey: string;
}

export const PREVIEW_CHUNK_SIZE = 16;
export const MAX_WORKS_PER_ROW = 12;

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

function sortDisplayItems(
  items: DisplayTagItem[],
  sortBy: TagSortBy,
  randomSeed: number,
  locale: ReturnType<typeof useLocale>
): DisplayTagItem[] {
  if (sortBy === 'name') {
    return [...items].sort((a, b) => compareStrings(a.displayLabel, b.displayLabel, locale));
  }
  if (sortBy === 'random') {
    return shuffleArray(items, createSeededRng(randomSeed));
  }
  return [...items].sort(
    (a, b) => b.stat.count - a.stat.count || compareStrings(a.displayLabel, b.displayLabel, locale)
  );
}

export function useTagBrowser(mode: 'tags' | 'artists', managing = false) {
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
  const deferredQuery = useDeferredValue(query);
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

  const categoryParam = searchParams.get('category')?.trim() || undefined;
  const effectiveCategory = managing ? undefined : categoryParam;
  const selectCategory = useCallback(
    (name: string | null) => {
      updateTagParams((params) => {
        if (name) params.set('category', name);
        else params.delete('category');
      });
    },
    [updateTagParams]
  );

  const clearTagViewParams = useCallback(() => {
    updateTagParams((params) => {
      params.delete('visibility');
      params.delete('ns');
      params.delete('q');
      params.delete('category');
    });
  }, [updateTagParams]);

  const [savedView] = useState(() => readSavedTagView(mode));
  const [visibleCount, setVisibleCount] = useState(
    () => savedView.visibleCount ?? PREVIEW_CHUNK_SIZE
  );
  const [randomSeed, setRandomSeed] = useState(
    () => savedView.randomSeed ?? Math.floor(Math.random() * 0x7fffffff)
  );

  const activeModeRef = useRef(mode);
  useEffect(() => {
    activeModeRef.current = mode;
    saveTagView(mode, { visibleCount, randomSeed });
  }, [mode, visibleCount, randomSeed]);

  const tagViewMode: TagViewMode = settings.tagViewMode;
  const effectiveViewMode: TagViewMode = managing ? 'list' : tagViewMode;
  const sortBy: TagSortBy = settings.tagSortBy;

  const { data: allStats = [], isLoading } = useTagStats(true, true, effectiveCategory);

  const allModeStats = useMemo(() => {
    const activeCatLower = effectiveCategory?.toLowerCase();
    return allStats.filter((s) => {
      if (mode === 'artists') return s.namespace === 'artist';
      if (s.namespace === 'artist') return false;
      if (activeCatLower && s.namespace === 'category' && s.text.trim().toLowerCase() === activeCatLower) {
        return false;
      }
      return true;
    });
  }, [allStats, mode, effectiveCategory]);

  const { visibleTotalCount, hiddenTotalCount } = useMemo(() => {
    let visible = 0;
    let hidden = 0;
    for (const s of allModeStats) {
      if (s.hidden) hidden += 1;
      else visible += 1;
    }
    return { visibleTotalCount: visible, hiddenTotalCount: hidden };
  }, [allModeStats]);

  const modeStats = useMemo(
    () => allModeStats.filter((s) => (tagVisibility === 'hidden' ? !!s.hidden : !s.hidden)),
    [allModeStats, tagVisibility]
  );

  const groups = useMemo(() => {
    const all = groupTagStatsByNamespace(modeStats, locale);
    return mode === 'artists'
      ? all.filter((g) => g.namespace === 'artist')
      : all.filter((g) => g.namespace !== 'artist');
  }, [modeStats, mode, locale]);

  const knownNamespaces = useMemo(
    () => new Set(groups.map((g) => g.namespace)),
    [groups]
  );

  // Fall back to 'all' when `ns` names nothing under the current visibility filter.
  const selectedNs =
    mode === 'artists'
      ? 'artist'
      : rawNs === 'all' || isLoading || knownNamespaces.has(rawNs)
        ? rawNs
        : 'all';
  const effectiveNs = mode === 'artists' ? 'artist' : selectedNs;
  const showSortControl = !managing && effectiveNs !== 'date_added';

  // Skip the mount run so a session-restored visibleCount survives.
  const filterKey = `${effectiveCategory ?? ''}|${rawNs}|${query}|${sortBy}|${tagViewMode}|${randomSeed}|${tagVisibility}`;
  const prevFilterKeyRef = useRef(filterKey);
  useEffect(() => {
    if (prevFilterKeyRef.current === filterKey) return;
    prevFilterKeyRef.current = filterKey;
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  }, [filterKey]);

  // Precompute display labels & lowercase search haystacks independent of query changes.
  const indexedGroups = useMemo(() => {
    return groups
      .filter((g) => effectiveNs === 'all' || g.namespace === effectiveNs)
      .map((g) => {
        const dupes = g.namespace === 'date_added' ? findDuplicateDateDays(g.tags) : undefined;
        const items: DisplayTagItem[] = g.tags.map((stat) => {
          const displayLabel = formatTagDisplayText(g.namespace, stat.text, dupes);
          const ns = stat.namespace ?? '';
          return {
            stat,
            tagQuery: formatTagQuery(stat.namespace, stat.text),
            displayLabel,
            searchKey: `${ns}:${stat.text}\0${ns}:${displayLabel}`.toLowerCase(),
          };
        });
        return { namespace: g.namespace, items };
      });
  }, [groups, effectiveNs]);

  const filteredGroups = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return indexedGroups;
    return indexedGroups
      .map((g) => ({
        namespace: g.namespace,
        items: g.items.filter((item) => item.searchKey.includes(q)),
      }))
      .filter((g) => g.items.length > 0);
  }, [indexedGroups, deferredQuery]);

  // Sort once: per-group only when list mode or single-namespace view is active.
  const preparedGroups = useMemo(() => {
    const shouldSortPerGroup = effectiveViewMode === 'list' || effectiveNs !== 'all';
    if (!shouldSortPerGroup) return filteredGroups;
    return filteredGroups.map((g) => ({
      namespace: g.namespace,
      items:
        g.namespace === 'date_added'
          ? g.items
          : sortDisplayItems(g.items, sortBy, randomSeed, locale),
    }));
  }, [filteredGroups, effectiveViewMode, effectiveNs, sortBy, randomSeed, locale]);

  const flatItems = useMemo(() => {
    if (effectiveViewMode === 'list') return [] as DisplayTagItem[];
    const combined = preparedGroups.flatMap((g) => g.items);
    if (effectiveNs === 'all') {
      return sortDisplayItems(combined, sortBy, randomSeed, locale);
    }
    return combined;
  }, [effectiveViewMode, preparedGroups, effectiveNs, sortBy, randomSeed, locale]);

  const visibleItems = useMemo(
    () => (effectiveViewMode !== 'list' ? flatItems.slice(0, visibleCount) : []),
    [effectiveViewMode, flatItems, visibleCount]
  );

  const totalFilteredCount = useMemo(
    () =>
      effectiveViewMode === 'list'
        ? preparedGroups.reduce((sum, g) => sum + g.items.length, 0)
        : flatItems.length,
    [effectiveViewMode, preparedGroups, flatItems]
  );

  const previewLimit = effectiveViewMode === 'rows' ? MAX_WORKS_PER_ROW : 1;

  const previewChunks = useMemo(() => {
    if (effectiveViewMode === 'list' || visibleItems.length === 0) return [] as string[][];
    const chunks: string[][] = [];
    for (let i = 0; i < visibleItems.length; i += PREVIEW_CHUNK_SIZE) {
      chunks.push(visibleItems.slice(i, i + PREVIEW_CHUNK_SIZE).map((it) => it.tagQuery));
    }
    return chunks;
  }, [effectiveViewMode, visibleItems]);

  const includeHidden = tagVisibility === 'hidden';
  const { previewMap, loadingTagQueries } = useQueries({
    queries: previewChunks.map((chunk) => ({
      queryKey: queryKeys.tagPreviews(previewLimit, chunk, includeHidden, effectiveCategory ?? ''),
      queryFn: () => api.getTagPreviews(chunk, previewLimit, includeHidden, effectiveCategory),
      staleTime: 5 * 60_000,
    })),
    combine: (results) => {
      const map = new Map<string, TagPreviewEntry>();
      const loadingSet = new Set<string>();
      for (let idx = 0; idx < results.length; idx++) {
        const res = results[idx];
        const chunk = previewChunks[idx];
        if (!chunk) continue;
        if (res?.data?.previews) {
          for (const [k, v] of Object.entries(res.data.previews)) {
            map.set(k, v);
          }
        } else if (res?.isLoading || res?.isFetching) {
          for (const q of chunk) loadingSet.add(q);
        }
      }
      return { previewMap: map, loadingTagQueries: loadingSet };
    },
  });

  const hasMoreItems = effectiveViewMode !== 'list' && flatItems.length > visibleCount;

  const setTagViewMode = useCallback((next: TagViewMode) => {
    updateSettings({ tagViewMode: next });
  }, []);

  const selectSort = useCallback(
    (next: TagSortBy) => {
      const reselectedRandom = next === 'random' && sortBy === 'random';
      updateSettings({ tagSortBy: next });
      if (reselectedRandom) {
        setRandomSeed((s) => s + 1);
      }
      return reselectedRandom;
    },
    [sortBy]
  );

  const loadMore = useCallback(() => setVisibleCount((c) => c + PREVIEW_CHUNK_SIZE), []);

  const resetView = useCallback(() => {
    clearTagViewParams();
    setVisibleCount(PREVIEW_CHUNK_SIZE);
  }, [clearTagViewParams]);

  return {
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
    flatItems,
    visibleItems,
    visibleCount,
    totalFilteredCount,
    previewMap,
    loadingTagQueries,
    hasMoreItems,
    selectSort,
    loadMore,
    resetView,
  };
}
