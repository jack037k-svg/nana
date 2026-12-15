import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '@/api/types';
import {
  clearReadingQueue,
  getReadingQueue,
  peekAdjacentIdsFromQueue,
  resolveAdjacentArchive,
  setReadingQueue,
  setReadingQueueFromArchives,
} from './readingQueue';

function makeArchive(id: string, overrides: Partial<Archive> = {}): Archive {
  return {
    id,
    isTankoubon: false,
    title: `Title ${id}`,
    filename: `${id}.cbz`,
    tagsRaw: '',
    tags: [],
    summary: '',
    isNew: false,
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
      recordsFiltered: 4,
    });

    const fetchRandom = vi.fn(async () => [makeArchive('rand1')]);
    const fetchNextPage = vi.fn(async (cont) => {
      expect(cont.nextStart).toBe(2);
      return {
        data: [makeArchive('a3'), makeArchive('a4')],
        recordsFiltered: 4,
        recordsTotal: 4,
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
      recordsFiltered: 10,
      historyOnly: true,
    });

    const fetchRandom = vi.fn(async () => [makeArchive('rand2')]);
    const fetchNextPage = vi.fn(async () => ({
      data: [makeArchive('unread1', { lastReadTime: 0 })],
      recordsFiltered: 10,
      recordsTotal: 10,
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
