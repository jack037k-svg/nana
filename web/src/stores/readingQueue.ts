import type { Archive, SearchResponse } from '@/api/types';

export interface ReadingQueueContinuation {
  category?: string;
  filter?: string;
  sortby: string;
  order: 'asc' | 'desc';
  newonly?: boolean;
  untaggedonly?: boolean;
  hidecompleted?: boolean;
  groupby_tanks?: boolean;
  nextStart: number;
  recordsFiltered: number;
  historyOnly?: boolean;
}

export interface ReadingQueueState {
  ids: string[];
  index: number;
  continuation?: ReadingQueueContinuation;
}

const STORAGE_KEY = 'nana.reading-queue.v1';
const MAX_QUEUE_LEN = 5000;

let cachedQueue: ReadingQueueState | null | undefined = undefined;

function loadQueue(): ReadingQueueState | null {
  if (cachedQueue !== undefined) return cachedQueue;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedQueue = null;
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<ReadingQueueState>;
    if (!Array.isArray(parsed.ids)) {
      cachedQueue = null;
      return null;
    }
    const ids = parsed.ids.filter((x): x is string => typeof x === 'string' && x.length > 0);
    const index = typeof parsed.index === 'number' ? parsed.index : -1;
    const continuation =
      parsed.continuation &&
      typeof parsed.continuation === 'object' &&
      typeof parsed.continuation.sortby === 'string' &&
      typeof parsed.continuation.nextStart === 'number' &&
      typeof parsed.continuation.recordsFiltered === 'number'
        ? parsed.continuation
        : undefined;
    cachedQueue = { ids, index, continuation };
    return cachedQueue;
  } catch {
    cachedQueue = null;
    return null;
  }
}

function saveQueue(next: ReadingQueueState | null) {
  cachedQueue = next;
  try {
    if (!next) {
      sessionStorage.removeItem(STORAGE_KEY);
    } else {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearReadingQueue() {
  saveQueue(null);
}

export function getReadingQueue(): ReadingQueueState | null {
  return loadQueue();
}

export function setReadingQueue(
  ids: string[],
  activeId: string,
  continuation?: ReadingQueueContinuation
) {
  const filtered = ids.filter((id) => Boolean(id) && !id.startsWith('TANK_'));
  if (filtered.length === 0) {
    saveQueue(null);
    return;
  }
  const trimmed = filtered.length > MAX_QUEUE_LEN ? filtered.slice(0, MAX_QUEUE_LEN) : filtered;
  const index = trimmed.indexOf(activeId);
  saveQueue({ ids: trimmed, index, continuation });
}

export function setReadingQueueFromArchives(
  archives: Archive[],
  activeId: string,
  continuation?: ReadingQueueContinuation
) {
  const ids = archives.filter((a) => !a.isTankoubon).map((a) => a.id);
  setReadingQueue(ids, activeId, continuation);
}

function resolveQueueIndex(queue: ReadingQueueState, currentId: string): number {
  let idx = queue.index;
  if (idx < 0 || idx >= queue.ids.length || queue.ids[idx] !== currentId) {
    idx = queue.ids.indexOf(currentId);
  }
  return idx;
}

/**
 * Reads both neighbouring ids around `currentId` without mutating the queue.
 * Unlike `resolveAdjacentArchive`, this never advances the index, fetches
 * continuation pages, or falls back to random — ids are simply absent when
 * the queue has no neighbour on that side. Used for display-only previews.
 */
export function peekAdjacentIdsFromQueue(currentId: string): { prevId?: string; nextId?: string } {
  const queue = loadQueue();
  if (!queue || queue.ids.length === 0) return {};

  const idx = resolveQueueIndex(queue, currentId);
  if (idx === -1) return {};

  return {
    ...(idx > 0 ? { prevId: queue.ids[idx - 1] } : {}),
    ...(idx < queue.ids.length - 1 ? { nextId: queue.ids[idx + 1] } : {}),
  };
}

export function peekAdjacentFromQueue(
  currentId: string,
  dir: 'prev' | 'next'
): { id: string; nextIndex: number } | null {
  const queue = loadQueue();
  if (!queue || queue.ids.length === 0) return null;

  const idx = resolveQueueIndex(queue, currentId);
  if (idx === -1) return null;

  const targetIdx = dir === 'next' ? idx + 1 : idx - 1;
  if (targetIdx < 0 || targetIdx >= queue.ids.length) return null;

  return { id: queue.ids[targetIdx], nextIndex: targetIdx };
}

function commitQueueIndex(nextIndex: number) {
  const queue = loadQueue();
  if (!queue) return;
  saveQueue({ ...queue, index: nextIndex });
}

function appendRandomToQueue(currentId: string, randomId: string, dir: 'prev' | 'next') {
  const existing = loadQueue();
  let ids: string[];
  let currentIdx: number;

  if (existing && existing.ids.length > 0) {
    ids = [...existing.ids];
    currentIdx =
      existing.index >= 0 && existing.index < ids.length && ids[existing.index] === currentId
        ? existing.index
        : ids.indexOf(currentId);
    if (currentIdx === -1) {
      ids = [currentId];
      currentIdx = 0;
    }
  } else {
    ids = [currentId];
    currentIdx = 0;
  }

  if (dir === 'next') {
    ids.push(randomId);
    let nextIndex = ids.length - 1;
    if (ids.length > MAX_QUEUE_LEN) {
      const drop = ids.length - MAX_QUEUE_LEN;
      ids = ids.slice(drop);
      nextIndex -= drop;
    }
    saveQueue({ ids, index: nextIndex, continuation: existing?.continuation });
  } else {
    ids.unshift(randomId);
    if (ids.length > MAX_QUEUE_LEN) {
      ids = ids.slice(0, MAX_QUEUE_LEN);
    }
    saveQueue({ ids, index: 0, continuation: existing?.continuation });
  }
}

export interface AdjacentArchiveResult {
  id: string;
  isRandom: boolean;
}

/**
 * Resolves the prev/next archive according to:
 * 1) Current library list ordering (if currentId is present and has a neighbor in dir)
 * 2) When moving next at the end of loaded pages and continuation metadata indicates more pages,
 *    lazily fetch the next page from the server and extend the queue seamlessly
 * 3) Random archive fallback whenever at the true list boundary, queue is absent, or currentId is missing
 */
export async function resolveAdjacentArchive(
  currentId: string,
  dir: 'prev' | 'next',
  fetchRandom: () => Promise<Archive[]>,
  fetchNextPage?: (continuation: ReadingQueueContinuation) => Promise<SearchResponse>
): Promise<AdjacentArchiveResult | null> {
  const queued = peekAdjacentFromQueue(currentId, dir);
  if (queued) {
    commitQueueIndex(queued.nextIndex);
    return { id: queued.id, isRandom: false };
  }

  // Try extending paginated queue seamlessly before falling back to random
  if (dir === 'next' && fetchNextPage) {
    const queue = loadQueue();
    if (queue && queue.continuation && queue.ids.includes(currentId)) {
      let cont: ReadingQueueContinuation | undefined = { ...queue.continuation };
      let ids = [...queue.ids];
      const existingSet = new Set(ids);

      for (let attempt = 0; attempt < 3 && cont && cont.nextStart < cont.recordsFiltered; attempt++) {
        const activeCont: ReadingQueueContinuation = cont;
        const res = await fetchNextPage(activeCont);
        const rawList = res.data ?? [];
        if (rawList.length === 0) {
          cont = undefined;
          break;
        }

        const nextStart: number = activeCont.nextStart + rawList.length;
        const recordsFiltered: number = res.recordsFiltered || activeCont.recordsFiltered;
        const hitUnreadInHistory: boolean = Boolean(
          activeCont.historyOnly && rawList.some((a) => a.lastReadTime <= 0)
        );

        const added: string[] = [];
        for (const arc of rawList) {
          if (arc.isTankoubon) continue;
          if (activeCont.historyOnly && arc.lastReadTime <= 0) continue;
          if (existingSet.has(arc.id)) continue;
          existingSet.add(arc.id);
          added.push(arc.id);
        }

        cont =
          hitUnreadInHistory || nextStart >= recordsFiltered
            ? undefined
            : { ...activeCont, nextStart, recordsFiltered };

        if (added.length > 0) {
          const nextIndex = ids.length;
          ids = [...ids, ...added];
          let adjustedIndex = nextIndex;
          if (ids.length > MAX_QUEUE_LEN) {
            const drop = ids.length - MAX_QUEUE_LEN;
            ids = ids.slice(drop);
            adjustedIndex = Math.max(0, adjustedIndex - drop);
          }
          saveQueue({ ids, index: adjustedIndex, continuation: cont });
          return { id: added[0], isRandom: false };
        }
      }

      saveQueue({ ...queue, ids, continuation: cont });
    }
  }

  const candidates = await fetchRandom();
  const valid = candidates.filter((a) => !a.isTankoubon && a.id !== currentId);
  if (valid.length === 0) return null;

  const picked = valid[0];
  appendRandomToQueue(currentId, picked.id, dir);
  return { id: picked.id, isRandom: true };
}

export interface EnsureAdjacentCommittedOptions {
  fetchRandom: () => Promise<Archive[]>;
  fetchNextPage?: (continuation: ReadingQueueContinuation) => Promise<SearchResponse>;
  /** Side to resolve first (typically the direction of the reached edge). */
  priorityDir?: 'prev' | 'next';
}

const ensureAdjacentInFlight = new Map<
  string,
  Promise<{ prevId?: string; nextId?: string }>
>();

/**
 * Commits any missing neighbours of `currentId` into the queue, resolving
 * each missing side through the same queued → continuation → random order
 * as click-time navigation. Used when the end-page overlay opens so the
 * previewed thumbnails are the actual destinations. Once committed, the
 * neighbours stay stable across dismiss/reopen (no re-roll). Concurrent
 * calls for the same archive share one in-flight promise; a failure on one
 * side does not stop the other side from being attempted.
 */
export function ensureAdjacentCommitted(
  currentId: string,
  opts: EnsureAdjacentCommittedOptions
): Promise<{ prevId?: string; nextId?: string }> {
  const existing = ensureAdjacentInFlight.get(currentId);
  if (existing) return existing;

  const promise = (async () => {
    const first: 'prev' | 'next' = opts.priorityDir === 'next' ? 'next' : 'prev';
    const order: Array<'prev' | 'next'> = [first, first === 'prev' ? 'next' : 'prev'];

    for (const dir of order) {
      const before = peekAdjacentIdsFromQueue(currentId);
      if (dir === 'prev' ? before.prevId : before.nextId) continue;

      try {
        await resolveAdjacentArchive(
          currentId,
          dir,
          async () => {
            // Exclude the current archive and its known neighbours so the
            // second side does not commit the same random pick as the first.
            const neighbours = peekAdjacentIdsFromQueue(currentId);
            const excluded = new Set(
              [currentId, neighbours.prevId, neighbours.nextId].filter(
                (x): x is string => Boolean(x)
              )
            );
            const candidates = await opts.fetchRandom();
            return candidates.filter((a) => !excluded.has(a.id));
          },
          opts.fetchNextPage
        );
      } catch {
        // Leave this side unresolved; the other side is still attempted and
        // click-time navigation will retry with its own error handling.
      }
    }

    return peekAdjacentIdsFromQueue(currentId);
  })();

  ensureAdjacentInFlight.set(currentId, promise);
  const clearInFlight = () => {
    if (ensureAdjacentInFlight.get(currentId) === promise) {
      ensureAdjacentInFlight.delete(currentId);
    }
  };
  void promise.then(clearInFlight, clearInFlight);

  return promise;
}
