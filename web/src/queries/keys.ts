import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  serverInfo: ['server-info'] as const,
  systemStatus: ['system-status'] as const,
  missingArchives: ['missing-archives'] as const,
  categories: ['categories'] as const,
  bookmarkLink: ['bookmark-link'] as const,
  tagStats: ['tag-stats-all'] as const,
  continueReading: ['continue-reading'] as const,
  homeNewArrivals: ['home-new-arrivals'] as const,
  randomArchivesRoot: ['random-archives'] as const,
  randomArchives: (seed: number) => ['random-archives', seed] as const,
  homeArtistPreviewsRoot: ['home-artist-previews'] as const,
  homeArtistPreviews: (queries: readonly string[]) => ['home-artist-previews', queries] as const,
  librarySearchRoot: ['library-search'] as const,
  librarySearch: (params: {
    mode: string;
    category: string;
    filter: string;
    sortby: string;
    orderOrRoll: string | number;
    newonly: boolean;
    untaggedonly: boolean;
    hidecompleted: boolean;
    groupByTanks: boolean;
  }) =>
    [
      'library-search',
      params.mode,
      params.category,
      params.filter,
      params.sortby,
      params.orderOrRoll,
      params.newonly,
      params.untaggedonly,
      params.hidecompleted,
      params.groupByTanks,
    ] as const,
  archiveDetail: (id: string) => ['archive-detail', id] as const,
  archiveFiles: (id: string) => ['archive-files', id] as const,
  tankoubons: ['tankoubons'] as const,
  tankoubonFullRoot: ['tankoubon-full'] as const,
  tankoubonFull: (id: string | null) => ['tankoubon-full', id] as const,
  tagPreviewsRoot: ['tag-previews'] as const,
  tagPreviews: (limit: number, chunk: readonly string[]) => ['tag-previews', limit, chunk] as const,
  displayPreviewArchives: (groupByTanks: boolean) => ['display-preview-archives', groupByTanks] as const,
};

/**
 * Invalidates all queries affected when an archive's metadata, membership, thumbnail, or existence changes.
 */
export async function invalidateArchiveMutations(queryClient: QueryClient, archiveId?: string) {
  await Promise.all([
    ...(archiveId ? [queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) })] : []),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.categories }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tankoubons }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tankoubonFullRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tagStats }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tagPreviewsRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.continueReading }),
    queryClient.invalidateQueries({ queryKey: queryKeys.homeNewArrivals }),
    queryClient.invalidateQueries({ queryKey: queryKeys.homeArtistPreviewsRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.randomArchivesRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.serverInfo }),
    queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }),
  ]);
}

export async function invalidateCategoryMutations(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.categories }),
    queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLink }),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
  ]);
}

export async function invalidateTankoubonMutations(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.tankoubons }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tankoubonFullRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
  ]);
}

export async function invalidateReadingProgress(queryClient: QueryClient, archiveId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.continueReading }),
    queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
  ]);
}
