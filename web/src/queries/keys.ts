import type { QueryClient } from '@tanstack/react-query';

export const queryKeys = {
  serverInfo: ['server-info'] as const,
  systemStatus: ['system-status'] as const,
  missingArchives: ['missing-archives'] as const,
  tagStatsRoot: ['tag-stats'] as const,
  tagStats: (includeHiddenTags = false, category = '') => ['tag-stats', includeHiddenTags, category] as const,
  continueReading: ['continue-reading'] as const,
  homePreferences: ['home-preferences'] as const,
  homeShelfQueryRoot: ['home-shelf-query'] as const,
  homeShelfQuery: (shelfKey: string, seed: number) => ['home-shelf-query', shelfKey, seed] as const,
  homeShelfPreviewRoot: ['home-shelf-preview'] as const,
  homeShelfPreview: (paramsKey: string, seed: number) => ['home-shelf-preview', paramsKey, seed] as const,
  randomArchivesRoot: ['random-archives'] as const,
  randomArchives: (seed: number) => ['random-archives', seed] as const,
  homeArtistPreviewsRoot: ['home-artist-previews'] as const,
  homeArtistPreviews: (limit: number, queries: readonly string[]) =>
    ['home-artist-previews', limit, queries] as const,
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
    includehiddentags?: boolean;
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
      params.includehiddentags ?? false,
    ] as const,
  archiveDetail: (id: string) => ['archive-detail', id] as const,
  archiveFiles: (id: string) => ['archive-files', id] as const,
  tagPreviewsRoot: ['tag-previews'] as const,
  tagPreviews: (limit: number, chunk: readonly string[], includeHiddenTags = false, category = '') =>
    ['tag-previews', limit, chunk, includeHiddenTags, category] as const,
  displayPreviewArchives: ['display-preview-archives'] as const,
};

/**
 * Invalidates all queries affected when an archive's metadata, membership, thumbnail, or existence changes.
 */
export async function invalidateArchiveMutations(queryClient: QueryClient, archiveId?: string) {
  await Promise.all([
    ...(archiveId ? [queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) })] : []),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tagStatsRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.tagPreviewsRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.continueReading }),
    queryClient.invalidateQueries({ queryKey: queryKeys.homeShelfQueryRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.homeArtistPreviewsRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.randomArchivesRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.serverInfo }),
    queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }),
  ]);
}

export async function invalidateReadingProgress(queryClient: QueryClient, archiveId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.continueReading }),
    queryClient.invalidateQueries({ queryKey: queryKeys.homeShelfQueryRoot }),
    queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
  ]);
}
