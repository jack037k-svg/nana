import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  serverInfo: ['server-info'] as const,
  systemStatus: ['system-status'] as const,
  missingArchives: ['missing-archives'] as const,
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
    favoriteonly: boolean;
    untaggedonly: boolean;
    hidecompleted: boolean;
  }) =>
    [
      'library-search',
      params.mode,
      params.category,
      params.filter,
      params.sortby,
      params.orderOrRoll,
      params.newonly,
      params.favoriteonly,
      params.untaggedonly,
      params.hidecompleted,
    ] as const,
  archiveDetail: (id: string) => ['archive-detail', id] as const,
  archiveFiles: (id: string) => ['archive-files', id] as const,
  tagPreviewsRoot: ['tag-previews'] as const,
  tagPreviews: (limit: number, chunk: readonly string[]) => ['tag-previews', limit, chunk] as const,
  displayPreviewArchives: ['display-preview-archives'] as const,
};

/**
 * Invalidates all queries affected when an archive's metadata, membership, thumbnail, or existence changes.
 */
export async function invalidateArchiveMutations(queryClient: QueryClient, archiveId?: string) {
  await Promise.all([
    ...(archiveId ? [queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) })] : []),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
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

export async function invalidateReadingProgress(queryClient: QueryClient, archiveId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.continueReading }),
    queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
  ]);
}
