import { useSyncExternalStore } from 'react';

const overrides = new Map<string, number>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Records a session-local cover page override so thumbnails update immediately
 * using the documented `?page={n}` query parameter without cache-buster params.
 */
export function setCoverPageOverride(archiveId: string, page: number): void {
  if (!archiveId || !Number.isInteger(page) || page < 1) return;
  if (overrides.get(archiveId) === page) return;
  overrides.set(archiveId, page);
  emit();
}

export function getCoverPageOverride(archiveId: string): number | undefined {
  if (!archiveId) return undefined;
  return overrides.get(archiveId);
}

export function useCoverPageOverride(archiveId: string): number | undefined {
  return useSyncExternalStore(
    subscribe,
    () => getCoverPageOverride(archiveId),
    () => undefined
  );
}

export function clearCoverPageOverrides(): void {
  if (overrides.size === 0) return;
  overrides.clear();
  emit();
}
