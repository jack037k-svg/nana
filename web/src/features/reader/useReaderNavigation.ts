import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useJobActions } from '@/stores/jobs';
import { resolveAdjacentArchive } from '@/stores/readingQueue';
import { useSettings, type ReadingMode } from '@/stores/settings';
import {
  buildSpreads,
  findSpreadIndexForPage,
  isRTLMode,
  isVerticalGaplessMode,
  isVerticalMode,
  type PageDimensions,
} from './engine';
import { fetchContinuationPage, fetchRandomArchives } from './adjacentArchiveFetchers';
import { useReaderFullscreen } from './useReaderFullscreen';
import { useReaderKeyboard } from './useReaderKeyboard';
import { useReaderPreloader } from './useReaderPreloader';
import { useReaderProgress } from './useReaderProgress';

interface UseReaderNavigationOptions {
  archiveId: string;
  effectiveMode: ReadingMode;
  autoScrollActive: boolean;
  stopAutoScroll: () => void;
  showThumbs: boolean;
  showQuickSettings: boolean;
  isDetailOpen: boolean;
  isZoomed: boolean;
  onResetZoom: () => void;
  onCloseThumbs: () => void;
  onCloseQuickSettings: () => void;
  onArchiveChange: () => void;
}

export function resolveExitTarget(): 'back' | 'home' {
  if (typeof window === 'undefined') return 'home';
  const idx = (window.history.state as { idx?: number } | null)?.idx;
  return typeof idx === 'number' && idx > 0 ? 'back' : 'home';
}

interface ArchiveScopedState {
  forId: string;
  currentPage: number;
  jumpNonce: number;
  dimensions: Record<number, PageDimensions>;
  endPageEdge: 'start' | 'end' | null;
  switchingEpisode: boolean;
}

function createInitialArchiveState(forId: string): ArchiveScopedState {
  return {
    forId,
    currentPage: 1,
    jumpNonce: 0,
    dimensions: {},
    endPageEdge: null,
    switchingEpisode: false,
  };
}

export function useReaderNavigation({
  archiveId,
  effectiveMode,
  autoScrollActive,
  stopAutoScroll,
  showThumbs,
  showQuickSettings,
  isDetailOpen,
  isZoomed,
  onResetZoom,
  onCloseThumbs,
  onCloseQuickSettings,
  onArchiveChange,
}: UseReaderNavigationOptions) {
  const navigate = useNavigate();
  const settings = useSettings();
  const { t, translateError } = useI18n();
  const { notify } = useJobActions();

  const [state, setState] = useState<ArchiveScopedState>(() => createInitialArchiveState(archiveId));
  const currentState = state.forId === archiveId ? state : createInitialArchiveState(archiveId);
  const { currentPage, jumpNonce, dimensions, endPageEdge, switchingEpisode } = currentState;

  const navigatingEpisodeRef = useRef(false);
  const activeArchiveIdRef = useRef(archiveId);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeArchiveIdRef.current = archiveId;
    navigatingEpisodeRef.current = false;
    onArchiveChange();
  }, [archiveId, onArchiveChange]);

  const setCurrentPage = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setState((prev) => {
        const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
        const nextPage = typeof updater === 'function' ? updater(base.currentPage) : updater;
        if (nextPage === base.currentPage && prev.forId === archiveId) return prev;
        return { ...base, currentPage: nextPage };
      });
    },
    [archiveId]
  );

  const setEndPageEdge = useCallback(
    (edge: 'start' | 'end' | null) => {
      setState((prev) => {
        const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
        if (base.endPageEdge === edge && prev.forId === archiveId) return prev;
        return { ...base, endPageEdge: edge };
      });
    },
    [archiveId]
  );

  const setSwitchingEpisode = useCallback(
    (busy: boolean) => {
      setState((prev) => {
        const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
        if (base.switchingEpisode === busy && prev.forId === archiveId) return prev;
        return { ...base, switchingEpisode: busy };
      });
    },
    [archiveId]
  );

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

  const pages = useMemo(() => files?.pages ?? [], [files?.pages]);
  const totalPages = pages.length;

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

  const handleHydratePage = useCallback(
    (startPage: number) => {
      setState((prev) => {
        const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
        return { ...base, currentPage: startPage, jumpNonce: base.jumpNonce + 1 };
      });
    },
    [archiveId]
  );

  const handlePageDimensions = useCallback(
    (pageNum: number, dim: PageDimensions) => {
      setState((prev) => {
        const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
        const existing = base.dimensions[pageNum];
        if (existing && existing.width === dim.width && existing.height === dim.height) {
          return prev.forId === archiveId ? prev : base;
        }
        return { ...base, dimensions: { ...base.dimensions, [pageNum]: dim } };
      });
    },
    [archiveId]
  );

  const { initializedPage, markStartFromFirstIfCompleted } = useReaderProgress({
    archiveId,
    archive,
    totalPages,
    currentPage,
    visiblePages,
    onHydratePage: handleHydratePage,
  });

  useReaderPreloader({
    enabled: !isVertical,
    pages,
    currentPage,
    preloadBehind: settings.preloadBehind,
    preloadAhead: settings.preloadAhead,
    onPageDimensions: handlePageDimensions,
  });

  const { isFullscreen, toggleFullscreen } = useReaderFullscreen(settings.autoFullscreen);

  const exitReader = useCallback(() => {
    if (resolveExitTarget() === 'back') {
      navigate(-1);
    } else {
      navigate('/', { replace: true });
    }
  }, [navigate]);

  const goEpisode = useCallback(
    async (dir: 'prev' | 'next', opts?: { fromAutoScroll?: boolean }) => {
      if (!archiveId || navigatingEpisodeRef.current) return;
      const requestedFromId = archiveId;
      navigatingEpisodeRef.current = true;
      setSwitchingEpisode(true);
      setEndPageEdge(null);

      try {
        const res = await resolveAdjacentArchive(
          requestedFromId,
          dir,
          fetchRandomArchives,
          fetchContinuationPage
        );

        if (!mountedRef.current || activeArchiveIdRef.current !== requestedFromId) {
          return;
        }

        if (!res || res.id === requestedFromId) {
          navigatingEpisodeRef.current = false;
          setSwitchingEpisode(false);
          if (opts?.fromAutoScroll) {
            stopAutoScroll();
          } else {
            notify(t('reader.noAdjacentArchive'), 'info');
          }
          return;
        }

        markStartFromFirstIfCompleted();
        if (res.isRandom && !opts?.fromAutoScroll) {
          notify(t('reader.jumpedRandom'));
        }
        navigate(`/read/${encodeURIComponent(res.id)}`, { replace: true });
      } catch (e) {
        if (!mountedRef.current || activeArchiveIdRef.current !== requestedFromId) {
          return;
        }
        navigatingEpisodeRef.current = false;
        setSwitchingEpisode(false);
        if (opts?.fromAutoScroll) {
          stopAutoScroll();
        } else {
          notify(translateError(e, 'reader.switchEpisodeFailed'), 'error');
        }
      }
    },
    [
      archiveId,
      markStartFromFirstIfCompleted,
      navigate,
      notify,
      setEndPageEdge,
      setSwitchingEpisode,
      stopAutoScroll,
      t,
      translateError,
    ]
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
        setState((prev) => {
          const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
          return {
            ...base,
            currentPage: Math.min(totalPages, base.currentPage + 1),
            jumpNonce: base.jumpNonce + 1,
          };
        });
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
  }, [
    archiveId,
    totalPages,
    endPageEdge,
    isVertical,
    currentPage,
    spreadIndex,
    spreads,
    autoScrollActive,
    goEpisode,
    setCurrentPage,
    setEndPageEdge,
  ]);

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
        setState((prev) => {
          const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
          return {
            ...base,
            currentPage: Math.max(1, base.currentPage - 1),
            jumpNonce: base.jumpNonce + 1,
          };
        });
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
  }, [
    archiveId,
    totalPages,
    endPageEdge,
    isVertical,
    currentPage,
    spreadIndex,
    spreads,
    goEpisode,
    setCurrentPage,
    setEndPageEdge,
  ]);

  const handleVerticalReachStart = useCallback(() => {
    if (autoScrollActive) return;
    setEndPageEdge('start');
  }, [autoScrollActive, setEndPageEdge]);

  const handleVerticalReachEnd = useCallback(() => {
    if (autoScrollActive) {
      void goEpisode('next', { fromAutoScroll: true });
      return;
    }
    setEndPageEdge('end');
  }, [autoScrollActive, goEpisode, setEndPageEdge]);

  const jumpToPage = useCallback(
    (page: number) => {
      const clamped = Math.min(Math.max(1, page), Math.max(1, totalPages));
      setState((prev) => {
        const base = prev.forId === archiveId ? prev : createInitialArchiveState(archiveId);
        return {
          ...base,
          endPageEdge: null,
          currentPage: clamped,
          jumpNonce: base.jumpNonce + 1,
        };
      });
    },
    [archiveId, totalPages]
  );

  useReaderKeyboard({
    rtl,
    isVertical,
    fitMode: settings.fitMode,
    spreadCoverOffset: settings.spreadCoverOffset,
    isDetailOpen,
    showThumbs,
    showQuickSettings,
    endPageEdge,
    autoScrollActive,
    isZoomed,
    onResetZoom,
    goNext,
    goPrev,
    toggleFullscreen,
    stopAutoScroll,
    onDismissEndPage: () => setEndPageEdge(null),
    onCloseThumbs,
    onCloseQuickSettings,
    onExit: exitReader,
  });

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
    exitReader,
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
