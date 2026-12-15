import { api } from '@/api/client';
import type { Archive, SearchResponse } from '@/api/types';
import type { ReadingQueueContinuation } from '@/stores/readingQueue';

/** Random archive candidates used for prev/next fallback resolution. */
export async function fetchRandomArchives(): Promise<Archive[]> {
  const rand = await api.searchRandom({ count: 6 });
  return rand.data;
}

/** Fetches the next page of the library list that built the reading queue. */
export function fetchContinuationPage(cont: ReadingQueueContinuation): Promise<SearchResponse> {
  return api.search({
    category: cont.category,
    filter: cont.filter,
    start: cont.nextStart,
    sortby: cont.sortby,
    order: cont.order,
    newonly: cont.newonly,
    untaggedonly: cont.untaggedonly,
    hidecompleted: cont.hidecompleted,
    groupby_tanks: cont.groupby_tanks,
  });
}
