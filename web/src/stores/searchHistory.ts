import { normalizeSearchFilter } from '@/lib/searchQuery';
import { createStorageStore } from './storageStore';

const STORAGE_KEY = 'nana.search-history.v1';
const MAX_HISTORY = 12;

const historyStore = createStorageStore<string[]>({
  key: STORAGE_KEY,
  deserialize: (parsed) => {
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_HISTORY);
  },
});

export function recordSearchHistory(rawQuery: string) {
  const normalized = normalizeSearchFilter(rawQuery);
  if (!normalized) return;
  const current = historyStore.get();
  const next = [normalized, ...current.filter((item) => item !== normalized)].slice(0, MAX_HISTORY);
  if (next.length === current.length && next.every((v, i) => v === current[i])) {
    return;
  }
  historyStore.set(next);
}

export function removeSearchHistory(query: string) {
  const current = historyStore.get();
  const next = current.filter((item) => item !== query);
  if (next.length === current.length) return;
  historyStore.set(next);
}

export function clearSearchHistory() {
  if (historyStore.get().length === 0) return;
  historyStore.set([]);
}

export function useSearchHistory(): string[] {
  return historyStore.useStore();
}
