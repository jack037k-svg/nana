import { describe, expect, it } from 'vitest';
import type { Archive, HomeShelf, TagStat } from '@/api/types';
import { ja } from '@/i18n/ja';
import { interpolate } from '@/i18n';
import {
  buildMigratedHomePreferences,
  buildShelfDestination,
  createDefaultHomePreferences,
  extractContinueReading,
  hasQueryShelfConditions,
  mapHomeSortToLibrarySort,
  mapHomeSortToSearchSort,
  mapLibrarySortToHomeSort,
  pickRandomArtistTags,
  resolveAutoShelfTitle,
  resolveShelfTitle,
} from './homeShelves';

function makeArchive(id: string, overrides: Partial<Archive> = {}): Archive {
  return {
    id,
    title: `Archive ${id}`,
    filename: `${id}.cbz`,
    tagsRaw: '',
    tags: [],
    summary: '',
    isNew: false,
    isFavorite: false,
    favoritedAt: 0,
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

const tJa = (key: keyof typeof ja, params?: Record<string, string | number>) =>
  params ? interpolate(ja[key], params) : ja[key];

describe('extractContinueReading', () => {
  it('filters only in-progress archives and respects limit', () => {
    const items = [
      makeArchive('a1', { lastReadTime: 300, progress: 5, pageCount: 20 }),
      makeArchive('a2', { lastReadTime: 250, progress: 20, pageCount: 20 }),
      makeArchive('a3', { lastReadTime: 200, progress: 0, pageCount: 20 }),
      makeArchive('a4', { lastReadTime: 150, progress: 1, pageCount: 15 }),
      makeArchive('a5', { lastReadTime: 100, progress: 8, pageCount: 12 }),
    ];

    expect(extractContinueReading(items, 2).map((a) => a.id)).toEqual(['a1', 'a4']);
  });
});

describe('pickRandomArtistTags', () => {
  it('prefers artists with 2+ works over 1-work artists', () => {
    const stats: TagStat[] = [
      { namespace: 'artist', text: 'Alpha', count: 3 },
      { namespace: 'artist', text: 'Beta', count: 2 },
      { namespace: 'artist', text: 'Gamma', count: 5 },
      { namespace: 'artist', text: 'SoloOne', count: 1 },
      { namespace: 'group', text: 'NotArtist', count: 10 },
    ];

    const picked = pickRandomArtistTags(stats, 3, makeSeededRng(42));
    expect(picked).toHaveLength(3);
    expect(picked.map((p) => p.name).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(picked.find((p) => p.name === 'Alpha')?.query).toBe('artist:Alpha$');
  });

  it('falls back to 1-work artists when fewer than 3 multi-work artists exist', () => {
    const stats: TagStat[] = [
      { namespace: 'artist', text: 'Multi', count: 4 },
      { namespace: 'artist', text: 'Solo1', count: 1 },
      { namespace: 'artist', text: 'Solo2', count: 1 },
    ];

    const picked = pickRandomArtistTags(stats, 3, makeSeededRng(7));
    expect(picked).toHaveLength(3);
    expect(picked[0].name).toBe('Multi');
    expect(picked.map((p) => p.name).sort()).toEqual(['Multi', 'Solo1', 'Solo2']);
  });

  it('deduplicates case-insensitive artist tags and quotes names with spaces', () => {
    const stats: TagStat[] = [
      { namespace: 'artist', text: 'Sora Takahashi', count: 2 },
      { namespace: 'artist', text: 'sora takahashi', count: 5 },
    ];

    const picked = pickRandomArtistTags(stats, 3, makeSeededRng(1));
    expect(picked).toHaveLength(1);
    expect(picked[0].totalCount).toBe(5);
    expect(picked[0].query).toBe('"artist:Sora Takahashi"$');
  });
});

describe('home shelves customization helpers', () => {
  it('returns null when migrating default all-true legacy flags', () => {
    expect(buildMigratedHomePreferences(null)).toBeNull();
    expect(
      buildMigratedHomePreferences({
        showRandomCarousel: true,
        showHomeContinue: true,
        showHomeRandom: true,
        showHomeNew: true,
        showHomeArtists: true,
      })
    ).toBeNull();
  });

  it('migrates legacy disabled master toggle and per-shelf flags', () => {
    const allOff = buildMigratedHomePreferences({
      showRandomCarousel: false,
      showHomeContinue: true,
      showHomeRandom: true,
      showHomeNew: true,
      showHomeArtists: true,
    });
    expect(allOff?.customized).toBe(true);
    expect(allOff?.showAllBooks).toBe(true);
    expect(allOff?.shelves.every((s) => !s.visible)).toBe(true);

    const partial = buildMigratedHomePreferences({
      showRandomCarousel: true,
      showHomeContinue: true,
      showHomeRandom: false,
      showHomeNew: true,
      showHomeArtists: false,
    });
    expect(partial?.shelves.map((s) => [s.id, s.visible])).toEqual([
      ['continue', true],
      ['random', false],
      ['new', true],
      ['random-artists', false],
    ]);
  });

  it('creates default preferences with 4 visible shelves', () => {
    const defs = createDefaultHomePreferences();
    expect(defs.version).toBe(1);
    expect(defs.customized).toBe(false);
    expect(defs.showAllBooks).toBe(true);
    expect(defs.shelves).toHaveLength(4);
  });

  it('maps sorts between API, home shelves, and library UI', () => {
    expect(mapHomeSortToSearchSort('dateAdded')).toBe('date_added');
    expect(mapHomeSortToSearchSort('lastRead')).toBe('lastread');
    expect(mapHomeSortToSearchSort('favoritedAt')).toBe('favorited');
    expect(mapHomeSortToSearchSort('pageCount')).toBe('pages');
    expect(mapHomeSortToSearchSort('random')).toBe('random');

    expect(mapHomeSortToLibrarySort('pageCount')).toBeUndefined();
    expect(mapHomeSortToLibrarySort('dateAdded')).toBe('date_added');
    expect(mapLibrarySortToHomeSort('favorited')).toBe('favoritedAt');
  });

  it('builds destinations for continue, conditionless query, and filtered query shelves', () => {
    expect(buildShelfDestination({ id: 'c', type: 'continue', visible: true }).to).toBe('/history');

    const newShelf: HomeShelf = { id: 'n', type: 'query', visible: true, sort: 'dateAdded', order: 'desc' };
    expect(hasQueryShelfConditions(newShelf)).toBe(false);
    expect(buildShelfDestination(newShelf)).toEqual({
      to: '/books',
      applySort: { sortby: 'date_added', order: 'desc' },
    });

    const catShelf: HomeShelf = {
      id: 'cat',
      type: 'query',
      visible: true,
      category: 'Fiction',
      filter: 'tagA',
      newOnly: true,
      favoriteOnly: true,
      hideCompleted: true,
      untaggedOnly: true,
      sort: 'random',
      order: 'desc',
    };
    expect(hasQueryShelfConditions(catShelf)).toBe(true);
    expect(buildShelfDestination(catShelf).to).toBe(
      '/?category=Fiction&q=tagA&newonly=1&favoriteonly=1&hidecompleted=1&untaggedonly=1'
    );
  });

  it('resolves custom and auto-generated shelf titles', () => {
    const custom: HomeShelf = { id: '1', type: 'query', visible: true, title: 'My Pick', category: 'SF', sort: 'random' };
    expect(resolveShelfTitle(custom, tJa)).toBe('My Pick');

    const autoCat: HomeShelf = { id: '2', type: 'query', visible: true, category: 'SF', sort: 'random' };
    expect(resolveAutoShelfTitle(autoCat, tJa)).toContain('SF');
    expect(resolveAutoShelfTitle({ id: '3', type: 'query', visible: true, sort: 'dateAdded', order: 'desc' }, tJa)).toBe(
      ja['shelf.newArrivals']
    );
  });
});
