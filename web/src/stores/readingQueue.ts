import type { Archive, SearchResponse } from '@/api/types';

export interface ReadingQueueContinuation {
  category?: string;
  filter?: string;
  sortby: string;
  order: 'asc' | 'desc';
  newonly?: boolean;
  favoriteonly?: boolean;
  untaggedonly?: boolean;
  hidecompleted?: boolean;
  includehiddentags?: boolean;
  nextStart: number;
  total: number;
  historyOnly?: boolean;
}

export interface ReadingQueueState {
  ids: string[];
  index: number;
  continuation?: ReadingQueueContinuation;
}

const STORAGE_KEY = 'nana.reading-queue.v2';
const INDEX_STORAGE_KEY = 'nana.reading-queue.index.v2';
const MAX_QUEUE_LEN = 5000;

let cachedQueue: ReadingQueueState | null | undefined = undefined;
let queueOpChain: Promise<unknown> = Promise.resolve();

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const result = queueOpChain.then(fn, fn);
  queueOpChain = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

function loadIndexFromStorage(fallback: number): number {
  try {
    const raw = sessionStorage.getItem(INDEX_STORAGE_KEY);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= -1 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function saveIndexOnly(index: number) {
  try {
    sessionStorage.setItem(INDEX_STORAGE_KEY, String(index));
  } catch {
    // Ignore storage errors
  }
}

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
    const legacyIndex = typeof parsed.index === 'number' ? parsed.index : -1;
    const index = loadIndexFromStorage(legacyIndex);
    const continuation =
      parsed.continuation &&
      typeof parsed.continuation === 'object' &&
      typeof parsed.continuation.sortby === 'string' &&
      typeof parsed.continuation.nextStart === 'number' &&
      typeof parsed.continuation.total === 'number'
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
      sessionStorage.removeItem(INDEX_STORAGE_KEY);
    } else {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ids: next.ids, continuation: next.continuation })
      );
      saveIndexOnly(next.index);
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
  const filtered = ids.filter((id) => Boolean(id));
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
  const ids = archives.map((a) => a.id);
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
  if (queue.index === nextIndex) return;
  cachedQueue = { ...queue, index: nextIndex };
  saveIndexOnly(nextIndex);
}

function appendRandomToQueue(
  currentId: string,
  randomId: string,
  dir: 'prev' | 'next',
  commitIndex: boolean
) {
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
    let nextIndex = commitIndex ? ids.length - 1 : currentIdx;
    if (ids.length > MAX_QUEUE_LEN) {
      const drop = ids.length - MAX_QUEUE_LEN;
      ids = ids.slice(drop);
      nextIndex = Math.max(0, nextIndex - drop);
    }
    saveQueue({ ids, index: nextIndex, continuation: existing?.continuation });
  } else {
    ids.unshift(randomId);
    let nextIndex = commitIndex ? 0 : currentIdx + 1;
    if (ids.length > MAX_QUEUE_LEN) {
      ids = ids.slice(0, MAX_QUEUE_LEN);
      nextIndex = Math.min(nextIndex, ids.length - 1);
    }
    saveQueue({ ids, index: nextIndex, continuation: existing?.continuation });
  }
}

export interface AdjacentArchiveResult {
  id: string;
  isRandom: boolean;
}

export interface ResolveAdjacentOptions {
  commitIndex?: boolean;
}

async function resolveAdjacentArchiveUnlocked(
  currentId: string,
  dir: 'prev' | 'next',
  fetchRandom: () => Promise<Archive[]>,
  fetchNextPage?: (continuation: ReadingQueueContinuation) => Promise<SearchResponse>,
  opts?: ResolveAdjacentOptions
): Promise<AdjacentArchiveResult | null> {
  const commitIndex = opts?.commitIndex !== false;

  const queued = peekAdjacentFromQueue(currentId, dir);
  if (queued && queued.id !== currentId) {
    if (commitIndex) commitQueueIndex(queued.nextIndex);
    return { id: queued.id, isRandom: false };
  }

  // Try extending paginated queue seamlessly before falling back to random
  if (dir === 'next' && fetchNextPage) {
    const queue = loadQueue();
    if (queue && queue.continuation && queue.ids.includes(currentId)) {
      const currentIdx = resolveQueueIndex(queue, currentId);
      let cont: ReadingQueueContinuation | undefined = { ...queue.continuation };
      let ids = [...queue.ids];
      const existingSet = new Set(ids);

      for (let attempt = 0; attempt < 3 && cont && cont.nextStart < cont.total; attempt++) {
        const activeCont: ReadingQueueContinuation = cont;
        const res = await fetchNextPage(activeCont);
        const rawList = res.items ?? [];
        if (rawList.length === 0) {
          cont = undefined;
          break;
        }

        const nextStart: number = activeCont.nextStart + rawList.length;
        const totalFiltered: number = res.total || activeCont.total;
        const hitUnreadInHistory: boolean = Boolean(
          activeCont.historyOnly && rawList.some((a) => a.lastReadTime <= 0)
        );

        const added: string[] = [];
        for (const arc of rawList) {
          if (activeCont.historyOnly && arc.lastReadTime <= 0) continue;
          if (existingSet.has(arc.id)) continue;
          existingSet.add(arc.id);
          added.push(arc.id);
        }

        cont =
          hitUnreadInHistory || nextStart >= totalFiltered
            ? undefined
            : { ...activeCont, nextStart, total: totalFiltered };

        if (added.length > 0) {
          const nextIndex = commitIndex ? ids.length : currentIdx;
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
  const valid = candidates.filter((a) => a.id && a.id !== currentId);
  if (valid.length === 0) return null;

  const picked = valid[0];
  appendRandomToQueue(currentId, picked.id, dir, commitIndex);
  return { id: picked.id, isRandom: true };
}

/**
 * Resolves the prev/next archive according to:
 * 1) Current library list ordering (if currentId is present and has a neighbor in dir)
 * 2) When moving next at the end of loaded pages and continuation metadata indicates more pages,
 *    lazily fetch the next page from the server and extend the queue seamlessly
 * 3) Random archive fallback whenever at the true list boundary, queue is absent, or currentId is missing
 */
export function resolveAdjacentArchive(
  currentId: string,
  dir: 'prev' | 'next',
  fetchRandom: () => Promise<Archive[]>,
  fetchNextPage?: (continuation: ReadingQueueContinuation) => Promise<SearchResponse>,
  opts?: ResolveAdjacentOptions
): Promise<AdjacentArchiveResult | null> {
  return runSerialized(() =>
    resolveAdjacentArchiveUnlocked(currentId, dir, fetchRandom, fetchNextPage, opts)
  );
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
 * Commits any missing neighbours of `currentId` into the queue without moving
 * `queue.index`, resolving each missing side through the same queued →
 * continuation → random order as click-time navigation.
 */
export function ensureAdjacentCommitted(
  currentId: string,
  opts: EnsureAdjacentCommittedOptions
): Promise<{ prevId?: string; nextId?: string }> {
  const existing = ensureAdjacentInFlight.get(currentId);
  if (existing) return existing;

  const promise = runSerialized(async () => {
    const first: 'prev' | 'next' = opts.priorityDir === 'next' ? 'next' : 'prev';
    const order: Array<'prev' | 'next'> = [first, first === 'prev' ? 'next' : 'prev'];

    for (const dir of order) {
      const before = peekAdjacentIdsFromQueue(currentId);
      if (dir === 'prev' ? before.prevId : before.nextId) continue;

      try {
        await resolveAdjacentArchiveUnlocked(
          currentId,
          dir,
          async () => {
            const neighbours = peekAdjacentIdsFromQueue(currentId);
            const excluded = new Set(
              [currentId, neighbours.prevId, neighbours.nextId].filter(
                (x): x is string => Boolean(x)
              )
            );
            const candidates = await opts.fetchRandom();
            return candidates.filter((a) => !excluded.has(a.id));
          },
          opts.fetchNextPage,
          { commitIndex: false }
        );
      } catch {
        // Leave this side unresolved; the other side is still attempted and
        // click-time navigation will retry with its own error handling.
      }
    }

    return peekAdjacentIdsFromQueue(currentId);
  });

  ensureAdjacentInFlight.set(currentId, promise);
  const clearInFlight = () => {
    if (ensureAdjacentInFlight.get(currentId) === promise) {
      ensureAdjacentInFlight.delete(currentId);
    }
  };
  void promise.then(clearInFlight, clearInFlight);

  return promise;
}
