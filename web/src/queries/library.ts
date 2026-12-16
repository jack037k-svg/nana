import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useI18n, type MessageKey } from '@/i18n';
import { useJobActions, useJobsState } from '@/stores/jobs';
import { queryKeys } from './keys';

export function useServerInfo() {
  return useQuery({
    queryKey: queryKeys.serverInfo,
    queryFn: api.getInfo,
    staleTime: 60_000,
  });
}

export function useSystemStatus(enabled = true) {
  return useQuery({
    queryKey: queryKeys.systemStatus,
    queryFn: api.getSystemStatus,
    staleTime: 10_000,
    enabled,
  });
}

export function useMissingArchives(enabled = true) {
  return useQuery({
    queryKey: queryKeys.missingArchives,
    queryFn: api.getMissingArchives,
    staleTime: 10_000,
    enabled,
  });
}

export function useTagStats(enabled = true) {
  return useQuery({
    queryKey: queryKeys.tagStats,
    queryFn: () => api.getTagStats(1),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useArchiveDetail(id: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.archiveDetail(id),
    queryFn: () => api.getArchive(id),
    enabled: Boolean(id) && enabled,
    staleTime: 30_000,
  });
}

export function useContinueReading(enabled = true) {
  return useQuery({
    queryKey: queryKeys.continueReading,
    queryFn: () =>
      api.search({ start: 0, length: 30, sortby: 'lastread', order: 'desc' }),
    staleTime: 30_000,
    enabled,
  });
}

export function useDisplayPreviewArchives(enabled = true) {
  return useQuery({
    queryKey: queryKeys.displayPreviewArchives,
    queryFn: () =>
      api.search({ start: 0, sortby: 'title', order: 'asc' }),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useRescanLibrary() {
  const queryClient = useQueryClient();
  const { notify, trackJob } = useJobActions();
  const { isTaskRunning } = useJobsState();
  const { t, translateError } = useI18n();
  const [submitting, setSubmitting] = useState(false);

  const rescanning = submitting || isTaskRunning('library_scan');

  const rescan = useCallback(
    async (fallbackMessageKey: MessageKey = 'library.rescanned') => {
      if (rescanning) return;
      setSubmitting(true);
      try {
        const res = await api.scanLibrary();
        if (res.job) {
          trackJob(res.job, 'library_scan', undefined, {
            alreadyRunning: Boolean(res.already_running),
          });
        } else {
          await queryClient.invalidateQueries();
          notify(t(fallbackMessageKey), 'success');
        }
      } catch (err) {
        notify(translateError(err, 'library.rescanFailed'), 'error');
      } finally {
        setSubmitting(false);
      }
    },
    [notify, queryClient, rescanning, t, trackJob, translateError]
  );

  return { rescan, rescanning };
}
