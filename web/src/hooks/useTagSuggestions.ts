import { useMemo, useState } from 'react';
import type { Archive } from '@/api/types';
import { useLocale } from '@/i18n';
import { filterTagStatCandidates, normalizeTagKey } from '@/lib/tags';
import { useTagStats } from '@/queries/library';
import { computeFrequentTags, useTagClicks } from '@/stores/frequentTags';

interface UseTagSuggestionsOptions {
  enabled: boolean;
  token: string;
  isTyping: boolean;
  recentArchives?: Archive[];
  candidateLimit?: number;
  includeHiddenTags?: boolean;
}

export function useTagSuggestions({
  enabled,
  token,
  isTyping,
  recentArchives,
  candidateLimit = 12,
  includeHiddenTags = false,
}: UseTagSuggestionsOptions) {
  const locale = useLocale();
  const tagClicks = useTagClicks();
  const [activeIdx, setActiveIdx] = useState(-1);

  const { data: tagStats, isLoading: statsLoading } = useTagStats(enabled, includeHiddenTags);

  const tagWeightMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!enabled) return map;
    for (const stat of tagStats ?? []) {
      map.set(normalizeTagKey(stat.namespace, stat.text), stat.count);
    }
    return map;
  }, [enabled, tagStats]);

  const candidates = useMemo(
    () => (enabled && isTyping ? filterTagStatCandidates(tagStats ?? [], token, candidateLimit, locale) : []),
    [enabled, isTyping, tagStats, token, candidateLimit, locale]
  );

  const popularTags = useMemo(() => {
    if (!enabled) return [];
    const limit = isTyping ? 6 : 10;
    return computeFrequentTags({
      recentArchives,
      tagStats,
      clickCounts: tagClicks,
      limit,
      locale,
    }).map((item) => ({
      ...item,
      count: tagWeightMap.get(normalizeTagKey(item.namespace, item.text)),
    }));
  }, [enabled, isTyping, recentArchives, tagStats, tagClicks, tagWeightMap, locale]);

  const moveActiveIndex = (delta: 1 | -1) => {
    if (candidates.length === 0) return;
    setActiveIdx((prev) => {
      if (delta === 1) return (prev + 1) % candidates.length;
      return prev <= 0 ? candidates.length - 1 : prev - 1;
    });
  };

  const resetActiveIndex = () => setActiveIdx(-1);

  return {
    tagStats,
    statsLoading,
    candidates,
    popularTags,
    activeIdx,
    setActiveIdx,
    moveActiveIndex,
    resetActiveIndex,
  };
}
