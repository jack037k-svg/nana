import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { CacheClearTarget, JobTask } from '@/api/types';
import { useI18n, type MessageKey } from '@/i18n';
import { formatBytes } from '@/lib/format';
import {
  invalidateArchiveMutations,
  invalidateCategoryMutations,
  invalidateTankoubonMutations,
  queryKeys,
} from '@/queries/keys';
import { useJobActions } from '@/stores/jobs';

export function useCreateCategoryMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: (body: { name: string; search?: string }) => api.createCategory(body),
    onSuccess: async () => {
      await invalidateCategoryMutations(queryClient);
      notify(t('categories.created'), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'categories.createFailed'), 'error');
    },
  });
}

export function useDeleteCategoryMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: (id: string) => api.deleteCategory(id),
    onSuccess: async () => {
      await invalidateCategoryMutations(queryClient);
      notify(t('categories.deleted'));
    },
    onError: (err) => {
      notify(translateError(err, 'categories.deleteFailed'), 'error');
    },
  });
}

export function useSetBookmarkLinkMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: (id: string) => api.setBookmarkLink(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.bookmarkLink });
      notify(t('categories.bookmarkSet'), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'categories.bookmarkSetFailed'), 'error');
    },
  });
}

export function useCreateTankoubonMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: (name: string) => api.createTankoubon(name),
    onSuccess: async () => {
      await invalidateTankoubonMutations(queryClient);
      notify(t('tankoubons.created'), 'success');
    },
    onError: (err) => {
      notify(translateError(err, 'tankoubons.createFailed'), 'error');
    },
  });
}

export function useDeleteTankoubonMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: (id: string) => api.deleteTankoubon(id),
    onSuccess: async () => {
      await invalidateTankoubonMutations(queryClient);
      notify(t('tankoubons.deleted'));
    },
    onError: (err) => {
      notify(translateError(err, 'tankoubons.deleteFailed'), 'error');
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

export function useToggleCategoryArchiveMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { translateError } = useI18n();

  return useMutation({
    mutationFn: ({
      catId,
      archiveId,
      included,
    }: {
      catId: string;
      archiveId: string;
      included: boolean;
    }) =>
      included
        ? api.removeArchiveFromCategory(catId, archiveId)
        : api.addArchiveToCategory(catId, archiveId),
    onSuccess: async (_data, { archiveId }) => {
      await invalidateArchiveMutations(queryClient, archiveId);
    },
    onError: (err) => {
      notify(translateError(err, 'collectionsPanel.categoryUpdateFailed'), 'error');
    },
  });
}

export function useToggleTankoubonArchiveMutation() {
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();

  return useMutation({
    mutationFn: ({
      tankId,
      archiveId,
      included,
    }: {
      tankId: string;
      archiveId: string;
      included: boolean;
    }) =>
      included
        ? api.removeArchiveFromTankoubon(tankId, archiveId)
        : api.addArchiveToTankoubon(tankId, archiveId),
    onSuccess: async (_data, { archiveId, included }) => {
      await invalidateArchiveMutations(queryClient, archiveId);
      notify(t(included ? 'collectionsPanel.seriesRemoved' : 'collectionsPanel.seriesAdded'));
    },
    onError: (err) => {
      notify(translateError(err, 'collectionsPanel.seriesUpdateFailed'), 'error');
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
