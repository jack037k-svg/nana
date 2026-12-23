import * as v from 'valibot';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Archive, TagStat } from '@/api/types';
import { compareStrings, type Locale } from '@/i18n';
import { formatTagQuery, normalizeTagKey } from '@/lib/tags';
import { getCurrentLocale } from '@/stores/settings';
import { createRawJsonStorage } from './rawJsonStorage';

export interface TagClickRecord {
  namespace: string;
  text: string;
  count: number;
  lastUsedAt: number;
}

export interface FrequentTagItem {
  key: string;
  namespace: string;
  text: string;
  query: string;
  score: number;
}

const STORAGE_KEY = 'nana.tag-clicks.v1';
const MAX_RECORDS = 200;

const IGNORED_NAMESPACES = new Set([
  'category',
  'date_added',
  'source',
  'timestamp',
  'upload',
  'time',
  'uploaded',
]);

const tagClickRecordSchema = v.object({
  namespace: v.string(),
  text: v.pipe(
    v.string(),
    v.check((s) => s.trim() !== '')
  ),
  count: v.pipe(v.number(), v.finite(), v.gtValue(0)),
  lastUsedAt: v.pipe(v.number(), v.finite()),
});

function deserializeClicks(raw: unknown): Record<string, TagClickRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, TagClickRecord> = {};
  for (const [k, entry] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = v.safeParse(tagClickRecordSchema, entry);
    if (parsed.success) {
      result[k] = parsed.output;
    }
  }
  return result;
}

const useClicksStore = create<{ clicks: Record<string, TagClickRecord> }>()(
  persist(() => ({ clicks: {} }), {
    name: STORAGE_KEY,
    storage: createRawJsonStorage<{ clicks: Record<string, TagClickRecord> }>({
      kind: 'local',
      deserialize: (raw) => ({ clicks: deserializeClicks(raw) }),
      serialize: (state) => state.clicks,
    }),
    merge: (persisted, current) => ({
      clicks: deserializeClicks((persisted as { clicks?: unknown } | undefined)?.clicks ?? current.clicks),
    }),
  })
);

export function isIgnoredTagNamespace(namespace: string | null | undefined): boolean {
  const ns = (namespace ?? '').trim().toLowerCase();
  return ns !== '' && IGNORED_NAMESPACES.has(ns);
}

export function recordTagInteraction(namespace: string | null | undefined, text: string) {
  const cleanText = text.trim();
  if (!cleanText) return;
  const cleanNs = (namespace ?? '').trim();
  if (isIgnoredTagNamespace(cleanNs)) return;

  const key = normalizeTagKey(cleanNs, cleanText);
  const current = useClicksStore.getState().clicks;
  const prev = current[key];
  const next: Record<string, TagClickRecord> = {
    ...current,
    [key]: {
      namespace: cleanNs,
      text: cleanText,
      count: (prev?.count ?? 0) + 1,
      lastUsedAt: Date.now(),
    },
  };

  const keys = Object.keys(next);
  if (keys.length > MAX_RECORDS) {
    keys
      .sort((a, b) => next[b].count - next[a].count || next[b].lastUsedAt - next[a].lastUsedAt)
      .slice(MAX_RECORDS)
      .forEach((k) => {
        delete next[k];
      });
  }

  useClicksStore.setState({ clicks: next });
}

export function useTagClicks(): Record<string, TagClickRecord> {
  return useClicksStore((state) => state.clicks);
}

/**
 * Computes "frequently viewed tags" by combining:
 * 1) Tags on recently read archives (lastread desc, cross-device)
 * 2) Local tag click/search interactions on this device
 * 3) Fallback to top library tag stats when reading/click history is sparse
 */
export function computeFrequentTags(params: {
  recentArchives?: Archive[];
  tagStats?: TagStat[];
  clickCounts: Record<string, TagClickRecord>;
  limit?: number;
  locale?: Locale;
}): FrequentTagItem[] {
  const { recentArchives = [], tagStats = [], clickCounts, limit = 10, locale = getCurrentLocale() } = params;
  const scores = new Map<string, FrequentTagItem>();
  // Candidates must exist in the provided tag stats. Callers pass visible-only
  // stats by default, which keeps globally hidden tags out of frequent lists
  // even when an older local click history still references them.
  const allowedKeys = new Set(tagStats.map((s) => normalizeTagKey(s.namespace, s.text)));

  const addScore = (ns: string, text: string, delta: number) => {
    const cleanText = text.trim();
    const cleanNs = ns.trim();
    if (!cleanText || isIgnoredTagNamespace(cleanNs)) return;
    const key = normalizeTagKey(cleanNs, cleanText);
    if (!allowedKeys.has(key)) return;
    const existing = scores.get(key);
    if (existing) {
      existing.score += delta;
    } else {
      scores.set(key, {
        key,
        namespace: cleanNs,
        text: cleanText,
        query: formatTagQuery(cleanNs || null, cleanText),
        score: delta,
      });
    }
  };

  // 1. Tags from recently read archives
  const readArchives = recentArchives.filter((a) => a.lastReadTime > 0).slice(0, 25);
  readArchives.forEach((arc, idx) => {
    const recencyWeight = 1 + (25 - idx) / 25;
    for (const tag of arc.tags) {
      addScore(tag.namespace, tag.text, 2 * recencyWeight);
    }
  });

  // 2. Local tag click/search history
  for (const rec of Object.values(clickCounts)) {
    if (rec.count > 0) {
      addScore(rec.namespace, rec.text, rec.count * 3);
    }
  }

  const ranked = Array.from(scores.values()).sort(
    (a, b) => b.score - a.score || compareStrings(a.text, b.text, locale)
  );

  // 3. Supplement with library-wide popular tags if history is still small
  if (ranked.length < limit && tagStats.length > 0) {
    const seen = new Set(ranked.map((r) => r.key));
    const popular = [...tagStats]
      .filter((s) => s.text.trim() !== '' && !isIgnoredTagNamespace(s.namespace))
      .sort((a, b) => b.count - a.count || compareStrings(a.text, b.text, locale));

    for (const stat of popular) {
      if (ranked.length >= limit) break;
      const ns = stat.namespace.trim();
      const text = stat.text.trim();
      const key = normalizeTagKey(ns, text);
      if (seen.has(key)) continue;
      seen.add(key);
      ranked.push({
        key,
        namespace: ns,
        text,
        query: formatTagQuery(ns || null, text),
        score: 0,
      });
    }
  }

  return ranked.slice(0, limit);
}
