import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import { useJobActions, useJobsList } from '@/stores/jobs';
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

export function useTagStats(enabled = true, includeHiddenTags = false, category?: string) {
  const normalizedCategory = category?.trim() ?? '';
  return useQuery({
    queryKey: queryKeys.tagStats(includeHiddenTags, normalizedCategory),
    queryFn: () => api.getTagStats(1, includeHiddenTags, normalizedCategory || undefined),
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

export function useHomePreferences(enabled = true) {
  return useQuery({
    queryKey: queryKeys.homePreferences,
    queryFn: api.getHomePreferences,
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useDisplayPreviewArchives(enabled = true) {
  return useQuery({
    queryKey: queryKeys.displayPreviewArchives,
    queryFn: () =>
      api.search({ start: 0, length: 30, sortby: 'title', order: 'asc' }),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useRescanLibrary() {
  const { notify, trackJob } = useJobActions();
  const { isTaskRunning } = useJobsList();
  const { translateError } = useI18n();
  const [submitting, setSubmitting] = useState(false);

  const rescanning = submitting || isTaskRunning('libraryScan');

  const rescan = useCallback(async () => {
      if (rescanning) return;
      setSubmitting(true);
      try {
        const res = await api.scanLibrary();
        trackJob(res.id, 'libraryScan');
      } catch (err) {
        notify(translateError(err, 'library.rescanFailed'), 'error');
      } finally {
        setSubmitting(false);
      }
    },
    [notify, rescanning, trackJob, translateError]
  );

  return { rescan, rescanning };
}
