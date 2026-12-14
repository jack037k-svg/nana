import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive } from '@/api/types';
import { invalidateReadingProgress } from '@/queries/keys';

interface UseReaderProgressOptions {
  archiveId: string;
  archive: Archive | undefined;
  totalPages: number;
  currentPage: number;
  visiblePages: number[];
  onHydratePage: (page: number) => void;
}

export function useReaderProgress({
  archiveId,
  archive,
  totalPages,
  currentPage,
  visiblePages,
  onHydratePage,
}: UseReaderProgressOptions) {
  const queryClient = useQueryClient();
  const [initializedPage, setInitializedPage] = useState(false);
  const startFromFirstOnCompletedRef = useRef(false);

  useEffect(() => {
    setInitializedPage(false);
  }, [archiveId]);

  const markStartFromFirstIfCompleted = useCallback(() => {
    startFromFirstOnCompletedRef.current = true;
  }, []);

  // Resume from saved progress once archive detail & file list are loaded
  useEffect(() => {
    if (!initializedPage && archive && totalPages > 0) {
      const saved = archive.progress;
      let start = saved >= 1 && saved <= totalPages ? saved : 1;
      if (startFromFirstOnCompletedRef.current && start >= totalPages) {
        start = 1;
      }
      startFromFirstOnCompletedRef.current = false;
      onHydratePage(start);
      setInitializedPage(true);
      if (archive.isNew) {
        api.setIsNew(archiveId, false).catch(() => {});
      }
    }
  }, [archive, totalPages, initializedPage, archiveId, onHydratePage]);

  // Debounced progress sync to server
  useEffect(() => {
    if (!initializedPage || !archiveId || totalPages === 0) return;
    const reportedPage = visiblePages[visiblePages.length - 1] ?? currentPage;
    const timer = window.setTimeout(() => {
      api
        .updateProgress(archiveId, reportedPage)
        .then(() => {
          void invalidateReadingProgress(queryClient, archiveId);
        })
        .catch(() => {});
    }, 500);
    return () => window.clearTimeout(timer);
  }, [archiveId, currentPage, visiblePages, totalPages, initializedPage, queryClient]);

  return {
    initializedPage,
    markStartFromFirstIfCompleted,
  };
}
