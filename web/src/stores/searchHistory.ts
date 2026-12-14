import { useSyncExternalStore } from 'react';
import { normalizeSearchFilter } from '@/lib/searchQuery';

const STORAGE_KEY = 'nana.search-history.v1';
const MAX_HISTORY = 12;

let historyList: string[] = loadHistory();
const listeners = new Set<() => void>();

function loadHistory(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

function persistHistory(next: string[]) {
  historyList = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach((l) => l());
}

export function recordSearchHistory(rawQuery: string) {
  const normalized = normalizeSearchFilter(rawQuery);
  if (!normalized) return;
  const next = [normalized, ...historyList.filter((item) => item !== normalized)].slice(0, MAX_HISTORY);
  if (next.length === historyList.length && next.every((v, i) => v === historyList[i])) {
    return;
  }
  persistHistory(next);
}

export function removeSearchHistory(query: string) {
  const next = historyList.filter((item) => item !== query);
  if (next.length === historyList.length) return;
  persistHistory(next);
}

export function clearSearchHistory() {
  if (historyList.length === 0) return;
  persistHistory([]);
}

export function useSearchHistory(): string[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => historyList
  );
}
