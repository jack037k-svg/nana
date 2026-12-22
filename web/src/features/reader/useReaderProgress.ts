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
  const [initializedForId, setInitializedForId] = useState<string | null>(null);
  const initializedPage = Boolean(archiveId) && initializedForId === archiveId;
  const startFromFirstOnCompletedRef = useRef(false);
  const pendingSaveRef = useRef<{ archiveId: string; page: number } | null>(null);
  const lastSavedRef = useRef<{ archiveId: string; page: number } | null>(null);
  const timerRef = useRef<number | null>(null);

  const reportedPage = visiblePages[visiblePages.length - 1] ?? currentPage;

  const markStartFromFirstIfCompleted = useCallback(() => {
    startFromFirstOnCompletedRef.current = true;
  }, []);

  const flushPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;
    const last = lastSavedRef.current;
    if (last && last.archiveId === pending.archiveId && last.page === pending.page) {
      return;
    }
    lastSavedRef.current = pending;
    api.updateProgressKeepalive(pending.archiveId, pending.page);
  }, []);

  // Resume from saved progress once archive detail & file list are loaded.
  useEffect(() => {
    if (initializedPage || !archive || !archiveId || totalPages <= 0) return;
    const saved = archive.progress;
    let start = saved >= 1 && saved <= totalPages ? saved : 1;
    if (startFromFirstOnCompletedRef.current && start >= totalPages) {
      start = 1;
    }
    startFromFirstOnCompletedRef.current = false;
    onHydratePage(start);
    lastSavedRef.current = { archiveId, page: start };
    pendingSaveRef.current = null;
    if (archive.isNew) {
      api.setIsNew(archiveId, false).catch(() => {});
    }
    const id = archiveId;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setInitializedForId((prev) => (prev === id ? prev : id));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [archive, totalPages, initializedPage, archiveId, onHydratePage]);

  // Flush pending progress when hiding or unloading the tab.
  useEffect(() => {
    const onPageHide = () => flushPending();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPending();
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushPending();
    };
  }, [flushPending, archiveId]);

  // Debounced progress sync to server keyed by scalar reportedPage.
  useEffect(() => {
    if (!initializedPage || !archiveId || totalPages === 0) return;
    const last = lastSavedRef.current;
    if (last && last.archiveId === archiveId && last.page === reportedPage) {
      pendingSaveRef.current = null;
      return;
    }

    pendingSaveRef.current = { archiveId, page: reportedPage };
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    const targetArchiveId = archiveId;
    const targetPage = reportedPage;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const pending = pendingSaveRef.current;
      if (pending && pending.archiveId === targetArchiveId && pending.page === targetPage) {
        pendingSaveRef.current = null;
      }
      lastSavedRef.current = { archiveId: targetArchiveId, page: targetPage };
      api
        .updateProgress(targetArchiveId, targetPage)
        .then(() => {
          void invalidateReadingProgress(queryClient, targetArchiveId);
        })
        .catch(() => {});
    }, 500);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [archiveId, reportedPage, totalPages, initializedPage, queryClient]);

  return {
    initializedPage,
    markStartFromFirstIfCompleted,
  };
}
