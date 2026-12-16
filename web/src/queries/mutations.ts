import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive, CacheClearTarget, JobTask, SearchResponse, TagPreviewsResponse } from '@/api/types';
import { useI18n, type MessageKey } from '@/i18n';
import { formatBytes } from '@/lib/format';
import {
  invalidateArchiveMutations,
  queryKeys,
} from '@/queries/keys';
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
                data: patchArchiveFavoriteInList(p.data, archiveId, isFavorite, favoritedAt) ?? p.data,
              })),
            }
          : old
      );
      queryClient.setQueriesData<SearchResponse>({ queryKey: queryKeys.continueReading }, (old) =>
        old ? { ...old, data: patchArchiveFavoriteInList(old.data, archiveId, isFavorite, favoritedAt) ?? old.data } : old
      );
      queryClient.setQueriesData<SearchResponse>({ queryKey: queryKeys.homeNewArrivals }, (old) =>
        old ? { ...old, data: patchArchiveFavoriteInList(old.data, archiveId, isFavorite, favoritedAt) ?? old.data } : old
      );
      queryClient.setQueriesData<{ data: Archive[] }>({ queryKey: queryKeys.randomArchivesRoot }, (old) =>
        old ? { ...old, data: patchArchiveFavoriteInList(old.data, archiveId, isFavorite, favoritedAt) ?? old.data } : old
      );
      queryClient.setQueriesData<TagPreviewsResponse>({ queryKey: queryKeys.homeArtistPreviewsRoot }, (old) => {
        if (!old?.previews) return old;
        const nextPreviews = { ...old.previews };
        for (const [k, entry] of Object.entries(nextPreviews)) {
          nextPreviews[k] = {
            ...entry,
            archives: patchArchiveFavoriteInList(entry.archives, archiveId, isFavorite, favoritedAt) ?? entry.archives,
          };
        }
        return { ...old, previews: nextPreviews };
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.librarySearchRoot }),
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
      await invalidateArchiveMutations(queryClient, archiveId);
      notify(t('thumbPicker.updated', { page }), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'thumbPicker.updateFailed'), 'error');
    },
  });
}

export function useLaunchJobMutation() {
  const queryClient = useQueryClient();
  const { notify, trackJob } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: async (vars: {
      task: JobTask;
      force?: boolean;
      fallbackSuccessKey: MessageKey;
      errorKey?: MessageKey;
    }) => {
      switch (vars.task) {
        case 'library_scan':
          return api.scanLibrary();
        case 'reapply_path_rules':
          return api.reapplyPathRules();
        case 'regen_thumbs':
          return api.regenThumbs(Boolean(vars.force));
        default:
          throw new Error(`Unsupported job task: ${vars.task}`);
      }
    },
    onSuccess: async (res, vars) => {
      if (res.job) {
        trackJob(res.job, vars.task, undefined, {
          alreadyRunning: Boolean(res.already_running),
          force: vars.force,
        });
      } else {
        await queryClient.invalidateQueries();
        notify(t(vars.fallbackSuccessKey), 'success');
      }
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
      if (res.removed_files === 0) {
        notify(t('settings.cacheAlreadyClean'), 'info');
      } else {
        const key = target === 'page_thumbs' ? 'settings.clearPageCacheDone' : 'settings.pruneOrphansDone';
        notify(
          t(key, {
            count: formatCount('item', res.removed_files),
            size: formatBytes(res.freed_bytes),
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
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.missingArchives }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }),
      ]);
      notify(t('settings.missingPurged', { count: formatCount('item', res.purged ?? 1) }), 'success');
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
