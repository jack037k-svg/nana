import * as v from 'valibot';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { normalizeSearchFilter } from '@/lib/searchQuery';
import { createRawJsonStorage } from './rawJsonStorage';

const STORAGE_KEY = 'nana.search-history.v1';
const MAX_HISTORY = 12;

const nonEmptyStringSchema = v.pipe(
  v.string(),
  v.check((s) => s.trim().length > 0)
);

function deserializeHistory(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  for (const item of raw) {
    const parsed = v.safeParse(nonEmptyStringSchema, item);
    if (parsed.success) {
      result.push(parsed.output);
      if (result.length >= MAX_HISTORY) break;
    }
  }
  return result;
}

const useHistoryStore = create<{ items: string[] }>()(
  persist(() => ({ items: [] as string[] }), {
    name: STORAGE_KEY,
    storage: createRawJsonStorage<{ items: string[] }>({
      kind: 'local',
      deserialize: (raw) => ({ items: deserializeHistory(raw) }),
      serialize: (state) => state.items,
    }),
    merge: (persisted, current) => ({
      items: deserializeHistory((persisted as { items?: unknown } | undefined)?.items ?? current.items),
    }),
  })
);

export function recordSearchHistory(rawQuery: string) {
  const normalized = normalizeSearchFilter(rawQuery);
  if (!normalized) return;
  const current = useHistoryStore.getState().items;
  const next = [normalized, ...current.filter((item) => item !== normalized)].slice(0, MAX_HISTORY);
  if (next.length === current.length && next.every((val, i) => val === current[i])) {
    return;
  }
  useHistoryStore.setState({ items: next });
}

export function removeSearchHistory(query: string) {
  const current = useHistoryStore.getState().items;
  const next = current.filter((item) => item !== query);
  if (next.length === current.length) return;
  useHistoryStore.setState({ items: next });
}

export function clearSearchHistory() {
  if (useHistoryStore.getState().items.length === 0) return;
  useHistoryStore.setState({ items: [] });
}

export function useSearchHistory(): string[] {
  return useHistoryStore((state) => state.items);
}
