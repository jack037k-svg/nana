/**
 * Flattens paginated infinite-query pages into a deduplicated array by item `id`,
 * preserving first-seen order and optionally filtering items.
 */
export function flattenUniqueById<Page, Item extends { id: string }>(
  pages: readonly Page[] | undefined,
  selectItems: (page: Page) => readonly Item[],
  predicate?: (item: Item) => boolean
): Item[] {
  if (!pages || pages.length === 0) return [];
  const seen = new Set<string>();
  const merged: Item[] = [];
  for (const page of pages) {
    for (const item of selectItems(page)) {
      if (predicate && !predicate(item)) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}
