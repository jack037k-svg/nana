import { useSyncExternalStore } from 'react';
import type { Archive, TagStat } from '@/api/types';
import { compareStrings, type Locale } from '@/i18n';
import { formatTagQuery } from '@/lib/tags';
import { getCurrentLocale } from '@/stores/settings';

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
  'date_added',
  'source',
  'timestamp',
  'upload',
  'time',
  'uploaded',
]);

let clickMap: Record<string, TagClickRecord> = loadClicks();
const listeners = new Set<() => void>();

function normalizeNamespace(ns: string | null | undefined): string {
  return (ns ?? '').trim().toLowerCase();
}

function makeKey(namespace: string, text: string): string {
  const ns = normalizeNamespace(namespace);
  const t = text.trim().toLowerCase();
  return ns ? `${ns}:${t}` : t;
}

function loadClicks(): Record<string, TagClickRecord> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, TagClickRecord>;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
}

function persistClicks(next: Record<string, TagClickRecord>) {
  clickMap = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach((l) => l());
}

export function isIgnoredTagNamespace(namespace: string | null | undefined): boolean {
  const ns = normalizeNamespace(namespace);
  return ns !== '' && IGNORED_NAMESPACES.has(ns);
}

export function recordTagInteraction(namespace: string | null | undefined, text: string) {
  const cleanText = text.trim();
  if (!cleanText) return;
  const cleanNs = (namespace ?? '').trim();
  if (isIgnoredTagNamespace(cleanNs)) return;

  const key = makeKey(cleanNs, cleanText);
  const prev = clickMap[key];
  const next: Record<string, TagClickRecord> = {
    ...clickMap,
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
      .sort((a, b) => (next[b].count - next[a].count) || (next[b].lastUsedAt - next[a].lastUsedAt))
      .slice(MAX_RECORDS)
      .forEach((k) => {
        delete next[k];
      });
  }

  persistClicks(next);
}

export function useTagClicks(): Record<string, TagClickRecord> {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => clickMap
  );
}

/**
 * Computes "frequently viewed tags" by combining:
 * 1) Tags on recently read archives from LANraragi (lastread desc, cross-device)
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

  const addScore = (ns: string, text: string, delta: number) => {
    const cleanText = text.trim();
    const cleanNs = ns.trim();
    if (!cleanText || isIgnoredTagNamespace(cleanNs)) return;
    const key = makeKey(cleanNs, cleanText);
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

  // 1. Tags from recently read archives (LANraragi reading history)
  const readArchives = recentArchives.filter((a) => !a.isTankoubon && a.lastReadTime > 0).slice(0, 25);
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
      .sort((a, b) => b.weight - a.weight || compareStrings(a.text, b.text, locale));

    for (const stat of popular) {
      if (ranked.length >= limit) break;
      const ns = (stat.namespace ?? '').trim();
      const text = stat.text.trim();
      const key = makeKey(ns, text);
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
