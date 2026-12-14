import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useJobs } from '@/stores/jobs';
import { resolveAdjacentArchive } from '@/stores/readingQueue';
import { updateSettings, useSettings, type ReadingMode } from '@/stores/settings';
import {
  buildSpreads,
  findSpreadIndexForPage,
  getPreloadWindow,
  isRTLMode,
  isVerticalGaplessMode,
  isVerticalMode,
  type PageDimensions,
} from './engine';

interface UseReaderNavigationOptions {
  archiveId: string;
  effectiveMode: ReadingMode;
  autoScrollActive: boolean;
  stopAutoScroll: () => void;
  showThumbs: boolean;
  showQuickSettings: boolean;
  isDetailOpen: boolean;
  onCloseThumbs: () => void;
  onCloseQuickSettings: () => void;
  onThumbBust: () => void;
  onArchiveChange: () => void;
}

export function useReaderNavigation({
  archiveId,
  effectiveMode,
  autoScrollActive,
  stopAutoScroll,
  showThumbs,
  showQuickSettings,
  isDetailOpen,
  onCloseThumbs,
  onCloseQuickSettings,
  onThumbBust,
  onArchiveChange,
}: UseReaderNavigationOptions) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const settings = useSettings();
  const { t, translateError } = useI18n();
  const { notify, trackJob } = useJobs();

  const [currentPage, setCurrentPage] = useState(1);
  const [initializedPage, setInitializedPage] = useState(false);
  const [jumpNonce, setJumpNonce] = useState(0);
  const [dimensions, setDimensions] = useState<Record<number, PageDimensions>>({});
  const [endPageEdge, setEndPageEdge] = useState<'start' | 'end' | null>(null);
  const [switchingEpisode, setSwitchingEpisode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const navigatingEpisodeRef = useRef(false);
  const startFromFirstOnCompletedRef = useRef(false);
  const preloadedRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const wheelLockRef = useRef(0);

  const isVertical = isVerticalMode(effectiveMode);
  const isVerticalGapless = isVerticalGaplessMode(effectiveMode);
  const rtl = isRTLMode(effectiveMode);

  const { data: archive } = useQuery({
    queryKey: queryKeys.archiveDetail(archiveId),
    queryFn: () => api.getArchive(archiveId),
    enabled: Boolean(archiveId),
  });

  const {
    data: files,
    isLoading: loadingFiles,
    error: filesError,
  } = useQuery({
    queryKey: queryKeys.archiveFiles(archiveId),
    queryFn: () => api.getArchiveFiles(archiveId),
    enabled: Boolean(archiveId),
    staleTime: 10 * 60_000,
  });

  const pages = files?.pages ?? [];
  const totalPages = pages.length;

  // Resume from LANraragi saved progress once loaded
  useEffect(() => {
    if (!initializedPage && archive && totalPages > 0) {
      const saved = archive.progress;
      let start = saved >= 1 && saved <= totalPages ? saved : 1;
      if (startFromFirstOnCompletedRef.current && start >= totalPages) {
        start = 1;
      }
      startFromFirstOnCompletedRef.current = false;
      setCurrentPage(start);
      setJumpNonce((n) => n + 1);
      setInitializedPage(true);
      if (archive.isNew) {
        api.setIsNew(archiveId, false).catch(() => {});
      }
    }
  }, [archive, totalPages, initializedPage, archiveId]);

  // Reset per-archive page state on archive switch
  useEffect(() => {
    setInitializedPage(false);
    setDimensions({});
    setCurrentPage(1);
    setEndPageEdge(null);
    navigatingEpisodeRef.current = false;
    setSwitchingEpisode(false);
    onArchiveChange();
  }, [archiveId, onArchiveChange]);

  const spreads = useMemo(
    () =>
      buildSpreads(totalPages, {
        mode: effectiveMode,
        spreadCoverOffset: settings.spreadCoverOffset,
        autoSingleWidePage: settings.autoSingleWidePage,
        dimensions,
      }),
    [totalPages, effectiveMode, settings.spreadCoverOffset, settings.autoSingleWidePage, dimensions]
  );

  const spreadIndex = useMemo(() => findSpreadIndexForPage(spreads, currentPage), [spreads, currentPage]);
  const visiblePages = spreads[spreadIndex] ?? (totalPages > 0 ? [currentPage] : []);
  const prevSpread = spreadIndex > 0 ? spreads[spreadIndex - 1] : null;
  const nextSpread = spreadIndex < spreads.length - 1 ? spreads[spreadIndex + 1] : null;

  // Queue page thumbnail generation when opening the quick thumb strip
  useEffect(() => {
    if (!showThumbs || !archiveId) return;
    api
      .queuePageThumbnails(archiveId)
      .then((res) => {
        if (res.job) {
          trackJob(res.job, 'job.pageThumbs', onThumbBust);
        }
      })
      .catch(() => {});
  }, [showThumbs, archiveId, trackJob, onThumbBust]);

  // Preload surrounding pages into browser cache
  useEffect(() => {
    if (totalPages === 0) return;
    const targets = getPreloadWindow(currentPage, totalPages, settings.preloadBehind, settings.preloadAhead);
    const keepUrls = new Set<string>();
    for (const pNum of targets) {
      const item = pages[pNum - 1];
      if (!item) continue;
      keepUrls.add(item.url);
      if (!preloadedRef.current.has(item.url)) {
        const img = new Image();
        img.decoding = 'async';
        img.src = item.url;
        preloadedRef.current.set(item.url, img);
      }
    }
    for (const url of Array.from(preloadedRef.current.keys())) {
      if (!keepUrls.has(url)) {
        const img = preloadedRef.current.get(url);
        if (img) img.src = '';
        preloadedRef.current.delete(url);
      }
    }
  }, [currentPage, totalPages, pages, settings.preloadBehind, settings.preloadAhead]);

  // Debounced progress sync to LANraragi
  useEffect(() => {
    if (!initializedPage || !archiveId || totalPages === 0) return;
    const reportedPage = visiblePages[visiblePages.length - 1] ?? currentPage;
    const timer = window.setTimeout(() => {
      api
        .updateProgress(archiveId, reportedPage)
        .then(() => {
          queryClient.invalidateQueries({ queryKey: queryKeys.continueReading });
        })
        .catch(() => {});
    }, 500);
    return () => window.clearTimeout(timer);
  }, [archiveId, currentPage, visiblePages, totalPages, initializedPage, queryClient]);

  // Auto-fullscreen & fullscreen state listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    if (settings.autoFullscreen && !document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [settings.autoFullscreen]);

  const goEpisode = useCallback(
    async (dir: 'prev' | 'next', opts?: { fromAutoScroll?: boolean }) => {
      if (!archiveId || navigatingEpisodeRef.current) return;
      navigatingEpisodeRef.current = true;
      setSwitchingEpisode(true);
      setEndPageEdge(null);

      try {
        const res = await resolveAdjacentArchive(
          archiveId,
          dir,
          async () => {
            const rand = await api.searchRandom({ count: 6 });
            return rand.data;
          },
          (cont) =>
            api.search({
              category: cont.category,
              filter: cont.filter,
              start: cont.nextStart,
              sortby: cont.sortby,
              order: cont.order,
              newonly: cont.newonly,
              untaggedonly: cont.untaggedonly,
              hidecompleted: cont.hidecompleted,
              groupby_tanks: cont.groupby_tanks,
            })
        );

        if (!res) {
          navigatingEpisodeRef.current = false;
          setSwitchingEpisode(false);
          if (opts?.fromAutoScroll) {
            stopAutoScroll();
          } else {
            notify(t('reader.noAdjacentArchive'), 'info');
          }
          return;
        }

        startFromFirstOnCompletedRef.current = true;
        if (res.isRandom && !opts?.fromAutoScroll) {
          notify(t('reader.jumpedRandom'));
        }
        navigate(`/read/${encodeURIComponent(res.id)}`, { replace: true });
      } catch (e) {
        navigatingEpisodeRef.current = false;
        setSwitchingEpisode(false);
        if (opts?.fromAutoScroll) {
          stopAutoScroll();
        } else {
          notify(translateError(e, 'reader.switchEpisodeFailed'), 'error');
        }
      }
    },
    [archiveId, navigate, notify, stopAutoScroll, t, translateError]
  );

  const goNext = useCallback(() => {
    if (totalPages === 0) return;
    if (endPageEdge === 'end') {
      void goEpisode('next');
      return;
    }
    if (endPageEdge === 'start') {
      setEndPageEdge(null);
      return;
    }
    if (isVertical) {
      if (currentPage < totalPages) {
        setCurrentPage((p) => Math.min(totalPages, p + 1));
        setJumpNonce((n) => n + 1);
      } else if (autoScrollActive) {
        void goEpisode('next', { fromAutoScroll: true });
      } else {
        setEndPageEdge('end');
      }
      return;
    }
    if (spreadIndex < spreads.length - 1) {
      setCurrentPage(spreads[spreadIndex + 1][0]);
    } else if (autoScrollActive) {
      void goEpisode('next', { fromAutoScroll: true });
    } else {
      setEndPageEdge('end');
    }
  }, [totalPages, endPageEdge, isVertical, currentPage, spreadIndex, spreads, autoScrollActive, goEpisode]);

  const goPrev = useCallback(() => {
    if (totalPages === 0) return;
    if (endPageEdge === 'start') {
      void goEpisode('prev');
      return;
    }
    if (endPageEdge === 'end') {
      setEndPageEdge(null);
      return;
    }
    if (isVertical) {
      if (currentPage > 1) {
        setCurrentPage((p) => Math.max(1, p - 1));
        setJumpNonce((n) => n + 1);
      } else {
        setEndPageEdge('start');
      }
      return;
    }
    if (spreadIndex > 0) {
      setCurrentPage(spreads[spreadIndex - 1][0]);
    } else {
      setEndPageEdge('start');
    }
  }, [totalPages, endPageEdge, isVertical, currentPage, spreadIndex, spreads, goEpisode]);

  const handleVerticalReachStart = useCallback(() => {
    if (autoScrollActive) return;
    setEndPageEdge('start');
  }, [autoScrollActive]);

  const handleVerticalReachEnd = useCallback(() => {
    if (autoScrollActive) {
      void goEpisode('next', { fromAutoScroll: true });
      return;
    }
    setEndPageEdge('end');
  }, [autoScrollActive, goEpisode]);

  const jumpToPage = useCallback(
    (page: number) => {
      const clamped = Math.min(Math.max(1, page), Math.max(1, totalPages));
      setEndPageEdge(null);
      setCurrentPage(clamped);
      setJumpNonce((n) => n + 1);
    },
    [totalPages]
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const handlePageDimensions = useCallback((pageNum: number, dim: PageDimensions) => {
    setDimensions((prev) => {
      const existing = prev[pageNum];
      if (existing && existing.width === dim.width && existing.height === dim.height) return prev;
      return { ...prev, [pageNum]: dim };
    });
  }, []);

  // PC keyboard shortcuts & mouse wheel page turns
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !isDetailOpen &&
        (endPageEdge || showThumbs || showQuickSettings || autoScrollActive)
      ) {
        if (endPageEdge) setEndPageEdge(null);
        else if (showThumbs) onCloseThumbs();
        else if (showQuickSettings) onCloseQuickSettings();
        else stopAutoScroll();
        return;
      }
      if (isDetailOpen || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          if (rtl) goNext();
          else goPrev();
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          if (rtl) goPrev();
          else goNext();
          break;
        case ' ':
        case 'PageDown':
          if (!isVertical) {
            e.preventDefault();
            goNext();
          }
          break;
        case 'PageUp':
          if (!isVertical) {
            e.preventDefault();
            goPrev();
          }
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'o':
        case 'O':
          e.preventDefault();
          updateSettings({ spreadCoverOffset: !settings.spreadCoverOffset });
          notify(
            t('reader.coverOffsetToast', {
              state: t(!settings.spreadCoverOffset ? 'common.on' : 'common.off'),
            })
          );
          break;
        case 'Escape':
          if (endPageEdge) setEndPageEdge(null);
          else if (showThumbs) onCloseThumbs();
          else if (showQuickSettings) onCloseQuickSettings();
          else if (autoScrollActive) stopAutoScroll();
          else navigate(-1);
          break;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (isVertical || isDetailOpen || showThumbs || showQuickSettings || settings.fitMode !== 'contain') return;
      const now = Date.now();
      if (now - wheelLockRef.current < 160) return;
      if (Math.abs(e.deltaY) > 25) {
        wheelLockRef.current = now;
        if (e.deltaY > 0) goNext();
        else goPrev();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, [
    rtl,
    isVertical,
    goNext,
    goPrev,
    toggleFullscreen,
    settings.spreadCoverOffset,
    settings.fitMode,
    isDetailOpen,
    showThumbs,
    showQuickSettings,
    endPageEdge,
    autoScrollActive,
    stopAutoScroll,
    onCloseThumbs,
    onCloseQuickSettings,
    navigate,
    notify,
    t,
  ]);

  return {
    archive,
    pages,
    totalPages,
    loadingFiles,
    filesError,
    currentPage,
    setCurrentPage,
    initializedPage,
    jumpNonce,
    dimensions,
    spreads,
    spreadIndex,
    visiblePages,
    prevSpread,
    nextSpread,
    endPageEdge,
    setEndPageEdge,
    switchingEpisode,
    isFullscreen,
    isVertical,
    isVerticalGapless,
    rtl,
    goEpisode,
    goNext,
    goPrev,
    jumpToPage,
    handleVerticalReachStart,
    handleVerticalReachEnd,
    handlePageDimensions,
    toggleFullscreen,
  };
}
