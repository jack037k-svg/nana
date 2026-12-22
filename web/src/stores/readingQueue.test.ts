import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '@/api/types';
import {
  clearReadingQueue,
  ensureAdjacentCommitted,
  getReadingQueue,
  peekAdjacentIdsFromQueue,
  resolveAdjacentArchive,
  setReadingQueue,
  setReadingQueueFromArchives,
} from './readingQueue';

function makeArchive(id: string, overrides: Partial<Archive> = {}): Archive {
  return {
    id,
    title: `Title ${id}`,
    filename: `${id}.cbz`,
    tagsRaw: '',
    tags: [],
    summary: '',
    isNew: false,
    isFavorite: false,
    favoritedAt: 0,
    extension: 'cbz',
    progress: 0,
    pageCount: 10,
    lastReadTime: 100,
    size: 100,
    toc: [],
    ...overrides,
  };
}

describe('readingQueue pagination continuation', () => {
  beforeEach(() => {
    clearReadingQueue();
  });

  it('fetches the next page seamlessly at the end of loaded items before falling back to random', async () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2')], 'a2', {
      sortby: 'title',
      order: 'asc',
      nextStart: 2,
      total: 4,
    });

    const fetchRandom = vi.fn(async () => [makeArchive('rand1')]);
    const fetchNextPage = vi.fn(async (cont) => {
      expect(cont.nextStart).toBe(2);
      return {
        items: [makeArchive('a3'), makeArchive('a4')],
        total: 4,
        offset: 0,
        limit: 2,
      };
    });

    const first = await resolveAdjacentArchive('a2', 'next', fetchRandom, fetchNextPage);
    expect(first).toEqual({ id: 'a3', isRandom: false });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
    expect(fetchRandom).not.toHaveBeenCalled();

    const second = await resolveAdjacentArchive('a3', 'next', fetchRandom, fetchNextPage);
    expect(second).toEqual({ id: 'a4', isRandom: false });
    expect(fetchNextPage).toHaveBeenCalledTimes(1);

    // Now truly at end -> falls back to random
    const third = await resolveAdjacentArchive('a4', 'next', fetchRandom, fetchNextPage);
    expect(third).toEqual({ id: 'rand1', isRandom: true });
    expect(fetchRandom).toHaveBeenCalledTimes(1);
  });

  it('stops extending history queue when unread items appear', async () => {
    setReadingQueueFromArchives([makeArchive('h1', { lastReadTime: 500 })], 'h1', {
      sortby: 'lastread',
      order: 'desc',
      nextStart: 1,
      total: 10,
      historyOnly: true,
    });

    const fetchRandom = vi.fn(async () => [makeArchive('rand2')]);
    const fetchNextPage = vi.fn(async () => ({
      items: [makeArchive('unread1', { lastReadTime: 0 })],
      total: 10,
        offset: 0,
        limit: 2,
    }));

    const res = await resolveAdjacentArchive('h1', 'next', fetchRandom, fetchNextPage);
    expect(res).toEqual({ id: 'rand2', isRandom: true });
    expect(getReadingQueue()?.continuation).toBeUndefined();
  });
});

describe('peekAdjacentIdsFromQueue', () => {
  beforeEach(() => {
    clearReadingQueue();
  });

  it('returns both neighbours in the middle without committing the index', () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2'), makeArchive('a3')], 'a2');

    expect(peekAdjacentIdsFromQueue('a2')).toEqual({ prevId: 'a1', nextId: 'a3' });
    expect(getReadingQueue()?.index).toBe(1);
  });

  it('omits the prev side at the head and the next side at the tail', () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2'), makeArchive('a3')], 'a1');

    expect(peekAdjacentIdsFromQueue('a1')).toEqual({ nextId: 'a2' });
    expect(peekAdjacentIdsFromQueue('a3')).toEqual({ prevId: 'a2' });
  });

  it('returns empty previews when there is no queue or the id is absent', () => {
    expect(peekAdjacentIdsFromQueue('a1')).toEqual({});

    setReadingQueueFromArchives([makeArchive('a1')], 'a1');
    expect(peekAdjacentIdsFromQueue('missing')).toEqual({});
    expect(peekAdjacentIdsFromQueue('a1')).toEqual({});
  });

  it('falls back to indexOf when the stored index is stale, without persisting it', () => {
    setReadingQueue(['a1', 'a2', 'a3'], 'a1');
    expect(getReadingQueue()?.index).toBe(0);

    expect(peekAdjacentIdsFromQueue('a3')).toEqual({ prevId: 'a2' });
    expect(getReadingQueue()?.index).toBe(0);
  });
});

describe('ensureAdjacentCommitted', () => {
  beforeEach(() => {
    clearReadingQueue();
  });

  it('does not fetch anything when both neighbours are already queued', async () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2'), makeArchive('a3')], 'a2');
    const fetchRandom = vi.fn(async () => [makeArchive('r1')]);
    const fetchNextPage = vi.fn(async () => ({
      items: [makeArchive('a4')],
      total: 4,
        offset: 0,
        limit: 2,
    }));

    const res = await ensureAdjacentCommitted('a2', { fetchRandom, fetchNextPage });
    expect(res).toEqual({ prevId: 'a1', nextId: 'a3' });
    expect(fetchRandom).not.toHaveBeenCalled();
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it('commits a random prev neighbour when prev is missing but next is queued', async () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2')], 'a1');
    const fetchRandom = vi.fn(async () => [makeArchive('r1'), makeArchive('r2')]);

    const res = await ensureAdjacentCommitted('a1', { fetchRandom });
    expect(res).toEqual({ prevId: 'r1', nextId: 'a2' });
    expect(fetchRandom).toHaveBeenCalledTimes(1);
    expect(peekAdjacentIdsFromQueue('a1')).toEqual({ prevId: 'r1', nextId: 'a2' });
  });

  it('extends the queue via continuation for a missing next instead of random', async () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2')], 'a2', {
      sortby: 'title',
      order: 'asc',
      nextStart: 2,
      total: 4,
    });
    const fetchRandom = vi.fn(async () => [makeArchive('r1')]);
    const fetchNextPage = vi.fn(async () => ({
      items: [makeArchive('a3'), makeArchive('a4')],
      total: 4,
        offset: 0,
        limit: 2,
    }));

    const res = await ensureAdjacentCommitted('a2', { fetchRandom, fetchNextPage });
    expect(res).toEqual({ prevId: 'a1', nextId: 'a3' });
    expect(fetchRandom).not.toHaveBeenCalled();
    expect(getReadingQueue()?.ids).toEqual(['a1', 'a2', 'a3', 'a4']);
  });

  it('falls back to random for next when continuation is exhausted', async () => {
    setReadingQueueFromArchives([makeArchive('a1'), makeArchive('a2')], 'a2', {
      sortby: 'title',
      order: 'asc',
      nextStart: 2,
      total: 2,
    });
    const fetchRandom = vi.fn(async () => [makeArchive('r1')]);
    const fetchNextPage = vi.fn(async () => ({
      items: [] as Archive[],
      total: 2,
      offset: 0,
      limit: 0,
    }));

    const res = await ensureAdjacentCommitted('a2', { fetchRandom, fetchNextPage });
    expect(res).toEqual({ prevId: 'a1', nextId: 'r1' });
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it('commits distinct random picks when both sides are missing', async () => {
    setReadingQueueFromArchives([makeArchive('a1')], 'a1');
    const fetchRandom = vi.fn(async () => [makeArchive('r1'), makeArchive('r2')]);

    const res = await ensureAdjacentCommitted('a1', { fetchRandom });
    expect(res).toEqual({ prevId: 'r1', nextId: 'r2' });
    expect(fetchRandom).toHaveBeenCalledTimes(2);
  });

  it('attempts the other side when one side fails to resolve', async () => {
    setReadingQueueFromArchives([makeArchive('a1')], 'a1');
    const fetchRandom = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([makeArchive('r2')]);

    const res = await ensureAdjacentCommitted('a1', { fetchRandom, priorityDir: 'prev' });
    expect(res).toEqual({ nextId: 'r2' });
  });

  it('shares one in-flight promise for concurrent calls on the same archive', async () => {
    setReadingQueueFromArchives([makeArchive('a1')], 'a1');
    let release!: (v: Archive[]) => void;
    const gate = new Promise<Archive[]>((resolve) => {
      release = resolve;
    });
    const fetchRandom = vi.fn(() => gate);

    const first = ensureAdjacentCommitted('a1', { fetchRandom });
    const second = ensureAdjacentCommitted('a1', { fetchRandom });
    expect(second).toBe(first);

    release([makeArchive('r1'), makeArchive('r2')]);
    await expect(first).resolves.toEqual({ prevId: 'r1', nextId: 'r2' });
    expect(fetchRandom).toHaveBeenCalledTimes(2);
  });

  it('stores index in its own key so stepping to a queued neighbor does not rewrite ids', async () => {
    setReadingQueue(['a1', 'a2', 'a3'], 'a1');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    setItemSpy.mockClear();

    const next = await resolveAdjacentArchive('a1', 'next', async () => []);
    expect(next).toEqual({ id: 'a2', isRandom: false });
    expect(getReadingQueue()?.index).toBe(1);

    const writtenKeys = setItemSpy.mock.calls.map(([k]) => k);
    expect(writtenKeys).toEqual(['nana.reading-queue.index.v2']);
    setItemSpy.mockRestore();
  });

  it('keeps queue.index anchored on currentId during ensureAdjacentCommitted and serializes with navigation', async () => {
    setReadingQueue(['a1'], 'a1');
    let releaseRandom!: (v: Archive[]) => void;
    const gate = new Promise<Archive[]>((resolve) => {
      releaseRandom = resolve;
    });
    const fetchRandom = vi.fn()
      .mockImplementationOnce(() => gate)
      .mockResolvedValueOnce([makeArchive('r-next')]);

    const commitPromise = ensureAdjacentCommitted('a1', { fetchRandom, priorityDir: 'prev' });
    // Concurrent navigation must serialize behind ensureAdjacentCommitted and resolve cleanly.
    const navPromise = resolveAdjacentArchive('a1', 'next', async () => [makeArchive('r-other')]);

    releaseRandom([makeArchive('r-prev')]);
    const committed = await commitPromise;
    expect(committed).toEqual({ prevId: 'r-prev', nextId: 'r-next' });

    const navResult = await navPromise;
    expect(navResult).toEqual({ id: 'r-next', isRandom: false });
    expect(getReadingQueue()?.index).toBe(2);
  });
});
