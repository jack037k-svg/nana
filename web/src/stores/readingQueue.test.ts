import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Archive } from '@/api/types';
import {
  clearReadingQueue,
  getReadingQueue,
  resolveAdjacentArchive,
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
