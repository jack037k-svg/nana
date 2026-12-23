import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api } from '@/api/client';
import type {
  Archive,
  CacheClearTarget,
  HomePreferences,
  HomePreferencesUpdateBody,
  JobTask,
  RandomResponse,
  SearchResponse,
  TagPreviewsResponse,
} from '@/api/types';
import { useI18n, type MessageKey } from '@/i18n';
import { formatBytes } from '@/lib/format';
import { invalidateArchiveMutations, queryKeys } from '@/queries/keys';
import { setCoverPageOverride } from '@/stores/coverOverride';
import { useJobActions } from '@/stores/jobs';

function patchArchiveFavoriteInList(list: Archive[] | undefined, archiveId: string, isFavorite: boolean, favoritedAt: number) {
  if (!list) return list;
  let changed = false;
  const next = list.map((a) => {
    if (a.id !== archiveId) return a;
    changed = true;
    return { ...a, isFavorite, favoritedAt };
  });
  return changed ? next : list;
}

function patchTagPreviewsFavorite(
  old: TagPreviewsResponse | undefined,
  archiveId: string,
  isFavorite: boolean,
  favoritedAt: number
): TagPreviewsResponse | undefined {
  if (!old?.previews) return old;
  let changed = false;
  const nextPreviews = { ...old.previews };
  for (const [k, entry] of Object.entries(nextPreviews)) {
    const nextArchives = patchArchiveFavoriteInList(entry.archives, archiveId, isFavorite, favoritedAt);
    if (nextArchives !== entry.archives && nextArchives) {
      changed = true;
      nextPreviews[k] = { ...entry, archives: nextArchives };
    }
  }
  return changed ? { ...old, previews: nextPreviews } : old;
}

function isRandomNonFavoriteShelfKey(shelfKey: unknown): boolean {
  if (typeof shelfKey !== 'string') return false;
  try {
    const parsed = JSON.parse(shelfKey) as unknown[];
    if (!Array.isArray(parsed)) return false;
    const favoriteOnly = Boolean(parsed[3]);
    const sort = parsed[6];
    return sort === 'random' && !favoriteOnly;
  } catch {
    return false;
  }
}

export function useToggleFavoriteMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: ({ archiveId, favorite }: { archiveId: string; favorite: boolean }) =>
      api.setArchiveFavorite(archiveId, favorite),
    onSuccess: async (res, { archiveId, favorite }) => {
      const isFavorite = res.isFavorite ?? favorite;
      const favoritedAt = res.favoritedAt ?? (isFavorite ? Math.floor(Date.now() / 1000) : 0);

      queryClient.setQueryData<Archive>(queryKeys.archiveDetail(archiveId), (old) =>
        old ? { ...old, isFavorite, favoritedAt } : old
      );
      queryClient.setQueriesData<InfiniteData<SearchResponse>>({ queryKey: queryKeys.librarySearchRoot }, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((p) => ({
                ...p,
                items: patchArchiveFavoriteInList(p.items, archiveId, isFavorite, favoritedAt) ?? p.items,
              })),
            }
          : old
      );
      queryClient.setQueriesData<SearchResponse>({ queryKey: queryKeys.continueReading }, (old) =>
        old ? { ...old, items: patchArchiveFavoriteInList(old.items, archiveId, isFavorite, favoritedAt) ?? old.items } : old
      );
      queryClient.setQueriesData<SearchResponse | RandomResponse>({ queryKey: queryKeys.homeShelfQueryRoot }, (old) =>
        old ? { ...old, items: patchArchiveFavoriteInList(old.items, archiveId, isFavorite, favoritedAt) ?? old.items } : old
      );
      queryClient.setQueriesData<SearchResponse | RandomResponse>({ queryKey: queryKeys.homeShelfPreviewRoot }, (old) =>
        old ? { ...old, items: patchArchiveFavoriteInList(old.items, archiveId, isFavorite, favoritedAt) ?? old.items } : old
      );
      queryClient.setQueriesData<RandomResponse>({ queryKey: queryKeys.randomArchivesRoot }, (old) =>
        old ? { ...old, items: patchArchiveFavoriteInList(old.items, archiveId, isFavorite, favoritedAt) ?? old.items } : old
      );
      queryClient.setQueriesData<TagPreviewsResponse>({ queryKey: queryKeys.homeArtistPreviewsRoot }, (old) =>
        patchTagPreviewsFavorite(old, archiveId, isFavorite, favoritedAt)
      );
      queryClient.setQueriesData<TagPreviewsResponse>({ queryKey: queryKeys.tagPreviewsRoot }, (old) =>
        patchTagPreviewsFavorite(old, archiveId, isFavorite, favoritedAt)
      );

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.librarySearchRoot,
          predicate: (query) => {
            const key = query.queryKey;
            const mode = key[1];
            const sortby = key[4];
            const favoriteOnly = key[7];
            return sortby !== 'random' || mode === 'favorites' || favoriteOnly === true;
          },
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.homeShelfQueryRoot,
          predicate: (query) => !isRandomNonFavoriteShelfKey(query.queryKey[1]),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.archiveDetail(archiveId) }),
      ]);
      notify(t(isFavorite ? 'bookmark.added' : 'bookmark.removed'), isFavorite ? 'success' : 'info');
    },
    onError: (err) => {
      notify(translateError(err, 'bookmark.failed'), 'error');
    },
  });
}

export function useUpdateArchiveMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: { title?: string; tags?: string; summary?: string };
      successKey?: MessageKey;
      errorKey?: MessageKey;
    }) => api.updateArchive(id, body),
    onSuccess: async (_data, vars) => {
      await invalidateArchiveMutations(queryClient, vars.id);
      notify(t(vars.successKey ?? 'meta.updated'), 'success');
    },
    onError: (err, vars) => {
      notify(translateError(err, vars.errorKey ?? 'meta.updateFailed'), 'error');
    },
  });
}

export function useDeleteArchiveMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: (id: string) => api.deleteArchive(id),
    onSuccess: async (_data, id) => {
      await invalidateArchiveMutations(queryClient, id);
      notify(t('detail.deleted'), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'detail.deleteFailed'), 'error');
    },
  });
}

export function useUpdateThumbnailPageMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: ({ archiveId, page }: { archiveId: string; page: number }) =>
      api.updateThumbnailPage(archiveId, page),
    onSuccess: async (_data, { archiveId, page }) => {
      setCoverPageOverride(archiveId, page);
      await invalidateArchiveMutations(queryClient, archiveId);
      notify(t('thumbPicker.updated', { page }), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'thumbPicker.updateFailed'), 'error');
    },
  });
}

export function useLaunchJobMutation() {
  const { notify, trackJob } = useJobActions();
  const { translateError } = useI18n();

  return useMutation({
    mutationFn: async (vars: {
      task: JobTask;
      force?: boolean;
      errorKey?: MessageKey;
    }) => {
      switch (vars.task) {
        case 'libraryScan':
          return api.scanLibrary();
        case 'reapplyPathRules':
          return api.reapplyPathRules();
        case 'regenThumbs':
          return api.regenThumbs(Boolean(vars.force));
        default:
          throw new Error(`Unsupported job task: ${vars.task}`);
      }
    },
    onSuccess: async (res, vars) => {
      trackJob(res.id, vars.task);
    },
    onError: (err, vars) => {
      notify(translateError(err, vars.errorKey ?? 'common.failed'), 'error');
    },
  });
}

export function useClearCacheMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, formatCount, translateError } = useI18n();

  return useMutation({
    mutationFn: (target: CacheClearTarget) => api.clearSystemCache(target),
    onSuccess: async (res, target) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus });
      if (res.removedFiles === 0) {
        notify(t('settings.cacheAlreadyClean'), 'info');
      } else {
        const key = target === 'pageThumbs' ? 'settings.clearPageCacheDone' : 'settings.pruneOrphansDone';
        notify(
          t(key, {
            count: formatCount('item', res.removedFiles),
            size: formatBytes(res.freedBytes),
          }),
          'success'
        );
      }
    },
    onError: (err) => {
      notify(translateError(err, 'common.failed'), 'error');
    },
  });
}

export function usePurgeMissingOneMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, formatCount, translateError } = useI18n();

  return useMutation({
    mutationFn: (id: string) => api.deleteMissingArchive(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.missingArchives }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }),
      ]);
      notify(t('settings.missingPurged', { count: formatCount('item', 1) }), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'common.failed'), 'error');
    },
  });
}

export function usePurgeMissingAllMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, formatCount, translateError } = useI18n();

  return useMutation({
    mutationFn: (fallbackCount: number) =>
      api.purgeMissingArchives({ all: true }).then((res) => ({ res, fallbackCount })),
    onSuccess: async ({ res, fallbackCount }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.missingArchives }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }),
      ]);
      notify(t('settings.missingPurged', { count: formatCount('item', res.purged ?? fallbackCount) }), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'common.failed'), 'error');
    },
  });
}

export function useUpdateHomePreferencesMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { translateError } = useI18n();

  return useMutation({
    mutationFn: (vars: { body: HomePreferencesUpdateBody; toastMessage?: string; silent?: boolean }) =>
      api.updateHomePreferences(vars.body),
    onMutate: async ({ body }) => {
      // Update the cache synchronously so @dnd-kit's OptimisticSortingPlugin observes
      // the reordered array on the next microtask instead of snapping back momentarily.
      const previous = queryClient.getQueryData<HomePreferences>(queryKeys.homePreferences);
      queryClient.setQueryData<HomePreferences>(queryKeys.homePreferences, {
        version: 1,
        customized: true,
        showAllBooks: body.showAllBooks,
        shelves: body.shelves,
      });
      await queryClient.cancelQueries({ queryKey: queryKeys.homePreferences });
      return { previous };
    },
    onSuccess: (data, vars) => {
      queryClient.setQueryData<HomePreferences>(queryKeys.homePreferences, data);
      if (!vars.silent && vars.toastMessage) {
        notify(vars.toastMessage, 'success');
      }
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(queryKeys.homePreferences, ctx.previous);
      }
      notify(translateError(err, 'common.failed'), 'error');
    },
  });
}
