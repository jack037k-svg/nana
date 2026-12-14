import { describe, expect, it } from 'vitest';
import type { Archive, TagStat } from '@/api/types';
import { extractContinueReading, extractNewArrivals, pickRandomArtistTags } from './homeShelves';

function makeArchive(id: string, overrides: Partial<Archive> = {}): Archive {
  return {
    id,
    isTankoubon: false,
    title: `Archive ${id}`,
    filename: `${id}.cbz`,
    tagsRaw: '',
    tags: [],
    summary: '',
    isNew: false,
    extension: 'cbz',
    progress: 0,
    pageCount: 20,
    lastReadTime: 0,
    size: 1024,
    toc: [],
    ...overrides,
  };
}

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('extractContinueReading', () => {
  it('filters only in-progress non-tankoubon archives and respects limit', () => {
    const items = [
      makeArchive('a1', { lastReadTime: 300, progress: 5, pageCount: 20 }),
      makeArchive('a2', { lastReadTime: 250, progress: 20, pageCount: 20 }), // completed
      makeArchive('a3', { lastReadTime: 200, progress: 0, pageCount: 20 }), // unread
      makeArchive('t1', { isTankoubon: true, lastReadTime: 400, progress: 3, pageCount: 10 }), // tank
      makeArchive('a4', { lastReadTime: 150, progress: 1, pageCount: 15 }),
      makeArchive('a5', { lastReadTime: 100, progress: 8, pageCount: 12 }),
    ];

    expect(extractContinueReading(items, 2).map((a) => a.id)).toEqual(['a1', 'a4']);
  });
});

describe('extractNewArrivals', () => {
  it('returns top unique archives preserving order', () => {
    const items = [makeArchive('n1'), makeArchive('n2'), makeArchive('n1'), makeArchive('n3')];
    expect(extractNewArrivals(items, 2).map((a) => a.id)).toEqual(['n1', 'n2']);
  });
});

describe('pickRandomArtistTags', () => {
  it('prefers artists with 2+ works over 1-work artists', () => {
    const stats: TagStat[] = [
      { namespace: 'artist', text: 'Alpha', weight: 3 },
      { namespace: 'artist', text: 'Beta', weight: 2 },
      { namespace: 'artist', text: 'Gamma', weight: 5 },
      { namespace: 'artist', text: 'SoloOne', weight: 1 },
      { namespace: 'group', text: 'NotArtist', weight: 10 },
    ];

    const picked = pickRandomArtistTags(stats, 3, makeSeededRng(42));
    expect(picked).toHaveLength(3);
    expect(picked.map((p) => p.name).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(picked.find((p) => p.name === 'Alpha')?.query).toBe('artist:Alpha$');
  });

  it('falls back to 1-work artists when fewer than 3 multi-work artists exist', () => {
    const stats: TagStat[] = [
      { namespace: 'artist', text: 'Multi', weight: 4 },
      { namespace: 'artist', text: 'Solo1', weight: 1 },
      { namespace: 'artist', text: 'Solo2', weight: 1 },
    ];

    const picked = pickRandomArtistTags(stats, 3, makeSeededRng(7));
    expect(picked).toHaveLength(3);
    expect(picked[0].name).toBe('Multi');
    expect(picked.map((p) => p.name).sort()).toEqual(['Multi', 'Solo1', 'Solo2']);
  });

  it('deduplicates case-insensitive artist tags and quotes names with spaces', () => {
    const stats: TagStat[] = [
      { namespace: 'artist', text: 'Sora Takahashi', weight: 2 },
      { namespace: 'artist', text: 'sora takahashi', weight: 5 },
    ];

    const picked = pickRandomArtistTags(stats, 3, makeSeededRng(1));
    expect(picked).toHaveLength(1);
    expect(picked[0].totalCount).toBe(5);
    expect(picked[0].query).toBe('"artist:Sora Takahashi"$');
  });
});
