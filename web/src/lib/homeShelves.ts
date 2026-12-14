import type { Archive, TagStat } from '@/api/types';
import { shuffleArray } from './random';
import { formatTagQuery } from './tags';

export { shuffleArray };

export interface ArtistTagChoice {
  key: string;
  name: string;
  query: string;
  totalCount: number;
}

/**
 * Extract in-progress archives for the "Continue Reading" shelf.
 * Preserves incoming order (expected: lastread desc).
 */
export function extractContinueReading(archives: Archive[], limit = 12): Archive[] {
  const seen = new Set<string>();
  const result: Archive[] = [];
  for (const arc of archives) {
    if (arc.isTankoubon) continue;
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
 * Extract newest archives for the "New Arrivals" shelf.
 * Preserves incoming order (expected: date_added desc).
 */
export function extractNewArrivals(archives: Archive[], limit = 12): Archive[] {
  const seen = new Set<string>();
  const result: Archive[] = [];
  for (const arc of archives) {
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
      if (stat.weight > existing.totalCount) {
        existing.totalCount = stat.weight;
      }
      continue;
    }
    artistMap.set(key, {
      key,
      name,
      query: formatTagQuery('artist', name),
      totalCount: stat.weight,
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
