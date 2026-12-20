import type { Archive, HomePreferences, HomeShelf, HomeShelfSort, TagStat } from '@/api/types';
import type { MessageKey } from '@/i18n';
import type { LegacyHomeShelfFlags, LibrarySortBy, SortOrder } from '@/stores/settings';
import { shuffleArray } from './random';
import { formatTagQuery } from './tags';

export const MAX_HOME_SHELVES = 30;
export const SHELF_LIMIT_OPTIONS = [6, 12, 18, 24] as const;
export const ARTIST_ROW_COUNT_OPTIONS = [1, 2, 3, 4, 5] as const;

export const HOME_SHELF_SORT_OPTIONS: readonly HomeShelfSort[] = [
  'random',
  'dateAdded',
  'lastRead',
  'favoritedAt',
  'title',
  'pageCount',
  'artist',
];

export interface ArtistTagChoice {
  key: string;
  name: string;
  query: string;
  totalCount: number;
}

export type ShelfTranslateFn = (key: MessageKey, params?: Record<string, string | number>) => string;
export type ShelfFormatCountFn = (unit: 'book' | 'bookPlus' | 'item' | 'volume' | 'page' | 'column' | 'second', count: number) => string;

/** Default server-synced home preferences matching Phase 1 layout. */
export function createDefaultHomePreferences(): HomePreferences {
  return {
    version: 1,
    customized: false,
    showAllBooks: true,
    shelves: [
      { id: 'continue', type: 'continue', visible: true, limit: 12 },
      { id: 'random', type: 'query', visible: true, sort: 'random', order: 'desc', limit: 12 },
      { id: 'new', type: 'query', visible: true, sort: 'dateAdded', order: 'desc', limit: 12 },
      { id: 'random-artists', type: 'random_artists', visible: true, rowCount: 3, limit: 12 },
    ],
  };
}

export function createNewShelfId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `sh-${Date.now().toString(36)}-${rand}`;
}

/**
 * Converts legacy pre-Phase-2 `localStorage` home shelf flags into the new
 * `HomePreferences` payload. Returns `null` when nothing was customized away
 * from all-true defaults so we don't needlessly mark the server as customized.
 */
export function buildMigratedHomePreferences(flags: LegacyHomeShelfFlags | null): HomePreferences | null {
  if (!flags) return null;
  const masterOn = flags.showRandomCarousel ?? true;
  const continueOn = masterOn && (flags.showHomeContinue ?? true);
  const randomOn = masterOn && (flags.showHomeRandom ?? true);
  const newOn = masterOn && (flags.showHomeNew ?? true);
  const artistsOn = masterOn && (flags.showHomeArtists ?? true);

  if (continueOn && randomOn && newOn && artistsOn) {
    return null;
  }

  return {
    version: 1,
    customized: true,
    showAllBooks: true,
    shelves: [
      { id: 'continue', type: 'continue', visible: continueOn, limit: 12 },
      { id: 'random', type: 'query', visible: randomOn, sort: 'random', order: 'desc', limit: 12 },
      { id: 'new', type: 'query', visible: newOn, sort: 'dateAdded', order: 'desc', limit: 12 },
      { id: 'random-artists', type: 'random_artists', visible: artistsOn, rowCount: 3, limit: 12 },
    ],
  };
}

/** True when a `query` shelf restricts by category, filter text, or boolean flags. */
export function hasQueryShelfConditions(shelf: HomeShelf): boolean {
  if (shelf.type !== 'query') return false;
  return Boolean(
    shelf.category?.trim() ||
      shelf.filter?.trim() ||
      shelf.newOnly ||
      shelf.favoriteOnly ||
      shelf.hideCompleted ||
      shelf.untaggedOnly
  );
}

/** Maps a HomeShelfSort enum to the archive search client sort name. */
export function mapHomeSortToSearchSort(sort?: HomeShelfSort): string {
  switch (sort) {
    case 'dateAdded':
      return 'date_added';
    case 'lastRead':
      return 'lastread';
    case 'favoritedAt':
      return 'favorited';
    case 'pageCount':
      return 'pages';
    case 'artist':
      return 'artist';
    case 'title':
      return 'title';
    case 'random':
    default:
      return 'random';
  }
}

/** Maps a HomeShelfSort enum to the library UI sort setting if supported. */
export function mapHomeSortToLibrarySort(sort?: HomeShelfSort): LibrarySortBy | undefined {
  switch (sort) {
    case 'random':
      return 'random';
    case 'dateAdded':
      return 'date_added';
    case 'lastRead':
      return 'lastread';
    case 'favoritedAt':
      return 'favorited';
    case 'title':
      return 'title';
    case 'artist':
      return 'artist';
    default:
      return undefined;
  }
}

export function mapLibrarySortToHomeSort(sort: LibrarySortBy): HomeShelfSort {
  switch (sort) {
    case 'date_added':
      return 'dateAdded';
    case 'lastread':
      return 'lastRead';
    case 'favorited':
      return 'favoritedAt';
    case 'artist':
      return 'artist';
    case 'title':
      return 'title';
    case 'random':
    default:
      return 'random';
  }
}

export function homeSortLabelKey(sort: HomeShelfSort): MessageKey {
  switch (sort) {
    case 'random':
      return 'sort.random';
    case 'dateAdded':
      return 'sort.dateAdded';
    case 'lastRead':
      return 'sort.lastread';
    case 'favoritedAt':
      return 'sort.favorited';
    case 'pageCount':
      return 'homeEditor.sortPages';
    case 'artist':
      return 'sort.artist';
    case 'title':
    default:
      return 'sort.title';
  }
}

/**
 * Resolves where a shelf's header / "View all" button should navigate.
 */
export function buildShelfDestination(shelf: HomeShelf): {
  to: string;
  applySort?: { sortby: LibrarySortBy; order: SortOrder };
} {
  if (shelf.type === 'continue') {
    return { to: '/history' };
  }
  if (shelf.type !== 'query') {
    return { to: '/books' };
  }

  const mappedSort = mapHomeSortToLibrarySort(shelf.sort);
  const applySort =
    mappedSort && (mappedSort !== 'favorited' || shelf.favoriteOnly)
      ? { sortby: mappedSort, order: shelf.order ?? 'desc' }
      : undefined;

  if (!hasQueryShelfConditions(shelf)) {
    return { to: '/books', applySort };
  }

  const params = new URLSearchParams();
  if (shelf.category?.trim()) params.set('category', shelf.category.trim());
  if (shelf.filter?.trim()) params.set('q', shelf.filter.trim());
  if (shelf.newOnly) params.set('newonly', '1');
  if (shelf.favoriteOnly) params.set('favoriteonly', '1');
  if (shelf.hideCompleted) params.set('hidecompleted', '1');
  if (shelf.untaggedOnly) params.set('untaggedonly', '1');

  const qs = params.toString();
  return { to: qs ? `/?${qs}` : '/books', applySort };
}

/** Generates a human-readable default title from shelf conditions. */
export function resolveAutoShelfTitle(shelf: HomeShelf, t: ShelfTranslateFn): string {
  if (shelf.type === 'continue') return t('shelf.continueReading');
  if (shelf.type === 'random_artists') return t('homeEditor.presetRandomArtists');

  const parts: string[] = [];
  if (shelf.category?.trim()) parts.push(shelf.category.trim());
  if (shelf.favoriteOnly) parts.push(t('nav.favorites'));
  if (shelf.newOnly) parts.push(t('filter.newOnly'));
  if (shelf.hideCompleted) parts.push(t('filter.hideCompleted'));
  if (shelf.untaggedOnly) parts.push(t('filter.untaggedOnly'));
  if (shelf.filter?.trim()) parts.push(shelf.filter.trim());

  if (parts.length === 0) {
    if (shelf.sort === 'random') return t('shelf.random');
    if (shelf.sort === 'dateAdded' && shelf.order !== 'asc') return t('shelf.newArrivals');
    if (shelf.sort === 'lastRead') return t('sort.lastread');
    if (shelf.sort === 'favoritedAt') return t('sort.favorited');
    if (shelf.sort) return t(homeSortLabelKey(shelf.sort));
    return t('homeEditor.customQueryTitle');
  }

  const joined = parts.join(' · ');
  if (shelf.sort === 'random') {
    return t('homeEditor.autoTitleRandomSuffix', { label: joined });
  }
  return joined;
}

export function resolveShelfTitle(shelf: HomeShelf, t: ShelfTranslateFn): string {
  const custom = shelf.title?.trim();
  return custom ? custom : resolveAutoShelfTitle(shelf, t);
}

/** Formats a compact one-line condition summary for the shelf editor list. */
export function formatShelfSummary(
  shelf: HomeShelf,
  t: ShelfTranslateFn,
  formatCount: ShelfFormatCountFn
): string {
  const limit = shelf.limit ?? 12;
  if (shelf.type === 'continue') {
    return t('homeEditor.summaryContinue', { limit: formatCount('book', limit) });
  }
  if (shelf.type === 'random_artists') {
    return t('homeEditor.summaryArtists', {
      rows: shelf.rowCount ?? 3,
      limit: formatCount('book', limit),
    });
  }

  const bits: string[] = [];
  if (shelf.category?.trim()) bits.push(`${t('ns.category')}:${shelf.category.trim()}`);
  if (shelf.filter?.trim()) bits.push(shelf.filter.trim());
  if (shelf.newOnly) bits.push(t('filter.newOnly'));
  if (shelf.favoriteOnly) bits.push(t('filter.favoriteOnly'));
  if (shelf.hideCompleted) bits.push(t('filter.hideCompleted'));
  if (shelf.untaggedOnly) bits.push(t('filter.untaggedOnly'));

  const sort = shelf.sort ?? 'dateAdded';
  if (sort === 'random') {
    bits.push(t('sort.random'));
  } else {
    bits.push(`${t(homeSortLabelKey(sort))}${shelf.order === 'asc' ? '↑' : '↓'}`);
  }
  bits.push(t('homeEditor.maxItems', { count: formatCount('book', limit) }));
  return bits.join(' · ');
}

/**
 * Stable cache key fragment representing a query shelf's fetch parameters.
 */
export function buildQueryShelfCacheKey(shelf: HomeShelf): string {
  return JSON.stringify([
    shelf.category?.trim() ?? '',
    shelf.filter?.trim() ?? '',
    Boolean(shelf.newOnly),
    Boolean(shelf.favoriteOnly),
    Boolean(shelf.hideCompleted),
    Boolean(shelf.untaggedOnly),
    shelf.sort ?? 'dateAdded',
    shelf.order ?? 'desc',
    shelf.limit ?? 12,
  ]);
}

/**
 * Extract in-progress archives for the "Continue Reading" shelf.
 * Preserves incoming order (expected: lastread desc).
 */
export function extractContinueReading(archives: Archive[], limit = 12): Archive[] {
  const seen = new Set<string>();
  const result: Archive[] = [];
  for (const arc of archives) {
    if (arc.lastReadTime <= 0) continue;
    if (arc.progress <= 0 || arc.pageCount <= 0 || arc.progress >= arc.pageCount) continue;
    if (seen.has(arc.id)) continue;
    seen.add(arc.id);
    result.push(arc);
    if (result.length >= limit) break;
  }
  return result;
}

/**
 * Pick up to `count` random artist tags from lightweight TagStat records.
 * Prefers artists with 2+ works so horizontal shelves feel rich, falling back
 * to 1-work artists only when fewer than `count` multi-work artists exist.
 */
export function pickRandomArtistTags(
  stats: TagStat[],
  count = 3,
  rng: () => number = Math.random
): ArtistTagChoice[] {
  if (count <= 0 || stats.length === 0) return [];

  const artistMap = new Map<string, ArtistTagChoice>();
  for (const stat of stats) {
    if ((stat.namespace ?? '').trim().toLowerCase() !== 'artist') continue;
    const name = stat.text.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = artistMap.get(key);
    if (existing) {
      if (stat.count > existing.totalCount) {
        existing.totalCount = stat.count;
      }
      continue;
    }
    artistMap.set(key, {
      key,
      name,
      query: formatTagQuery('artist', name),
      totalCount: stat.count,
    });
  }

  const multiWork: ArtistTagChoice[] = [];
  const singleWork: ArtistTagChoice[] = [];
  for (const choice of artistMap.values()) {
    if (choice.totalCount >= 2) {
      multiWork.push(choice);
    } else {
      singleWork.push(choice);
    }
  }

  const picked = shuffleArray(multiWork, rng).slice(0, count);
  if (picked.length < count) {
    picked.push(...shuffleArray(singleWork, rng).slice(0, count - picked.length));
  }
  return picked;
}
