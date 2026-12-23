import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { LoaderCircle } from 'lucide-react';
import { useI18n } from '@/i18n';
import { formatTagQuery } from '@/lib/tags';
import { useToggleFavoriteMutation } from '@/queries/mutations';
import { useOverlayActions, useOverlayState } from '@/stores/overlays';
import { updateSettings, useSettings, type ReadingMode } from '@/stores/settings';
import { EndPageOverlay } from './EndPageOverlay';
import { QuickThumbStrip } from './QuickThumbStrip';
import { ReaderBottomBar } from './ReaderBottomBar';
import { ReaderQuickSettingsSheet } from './ReaderQuickSettingsSheet';
import { ReaderTopBar } from './ReaderTopBar';
import { ReaderViewport } from './ReaderViewport';
import { usePageAutoScrollTicker, useReaderAutoScroll } from './useReaderAutoScroll';
import { useReaderHud } from './useReaderHud';
import { useAdjacentEpisodePreviews } from './useAdjacentEpisodePreviews';
import { useReaderNavigation } from './useReaderNavigation';
import { VerticalReader } from './VerticalReader';

export function ReaderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const settings = useSettings();
  const { t, translateError } = useI18n();
  const { isDetailOpen } = useOverlayState();
  const { openDetails } = useOverlayActions();
  const toggleFavorite = useToggleFavoriteMutation();
  const progressRingRef = useRef<HTMLButtonElement | null>(null);
  const lastWheelActivityRef = useRef(0);

  const [showThumbs, setShowThumbs] = useState(false);
  const [showQuickSettings, setShowQuickSettings] = useState(false);

  const effectiveMode: ReadingMode = settings.readingMode;

  const zoomScope = `${id}:${effectiveMode}:${settings.fitMode}`;
  const [zoomState, setZoomState] = useState({ scope: zoomScope, percent: 100 });
  const zoomPercent = zoomState.scope === zoomScope ? zoomState.percent : 100;
  const [zoomResetNonce, setZoomResetNonce] = useState(0);

  const handleZoomPercentChange = useCallback(
    (percent: number) => {
      setZoomState((prev) =>
        prev.scope === zoomScope && prev.percent === percent ? prev : { scope: zoomScope, percent }
      );
    },
    [zoomScope]
  );

  const handleResetZoom = useCallback(() => {
    setZoomResetNonce((n) => n + 1);
  }, []);

  const autoScroll = useReaderAutoScroll({
    archiveId: id,
    keepScreenAwake: settings.keepScreenAwake,
  });

  const handleArchiveChange = useCallback(() => setShowThumbs(false), []);
  const handleCloseThumbs = useCallback(() => setShowThumbs(false), []);
  const handleCloseQuickSettings = useCallback(() => setShowQuickSettings(false), []);

  const nav = useReaderNavigation({
    archiveId: id,
    effectiveMode,
    autoScrollActive: autoScroll.autoScrollActive,
    stopAutoScroll: autoScroll.stopAutoScroll,
    showThumbs,
    showQuickSettings,
    isDetailOpen,
    isZoomed: zoomPercent > 100,
    onResetZoom: handleResetZoom,
    onCloseThumbs: handleCloseThumbs,
    onCloseQuickSettings: handleCloseQuickSettings,
    onArchiveChange: handleArchiveChange,
  });

  const adjacentPreviews = useAdjacentEpisodePreviews(id, nav.endPageEdge);

  const hasOverlayOpen = showQuickSettings || showThumbs || isDetailOpen || Boolean(nav.endPageEdge);

  const hud = useReaderHud({
    autoScrollActive: autoScroll.autoScrollActive,
    hasOverlayOpen,
    isScrubbing: autoScroll.isScrubbing,
    onBeforeToggleHud: handleCloseThumbs,
  });

  const handleActivity = autoScroll.notifyActivity;
  useEffect(() => {
    const onWheelActivity = () => {
      const now = Date.now();
      if (now - lastWheelActivityRef.current < 1000) return;
      lastWheelActivityRef.current = now;
      handleActivity();
    };
    const opts: AddEventListenerOptions = { passive: true };
    window.addEventListener('pointerdown', handleActivity, opts);
    window.addEventListener('keydown', handleActivity, opts);
    window.addEventListener('wheel', onWheelActivity, opts);
    return () => {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('wheel', onWheelActivity);
    };
  }, [handleActivity]);

  const handleToggleAutoScroll = useCallback(() => {
    if (autoScroll.autoScrollActive) {
      hud.cancelAutoHide();
      autoScroll.stopAutoScroll('manual');
      return;
    }
    nav.setEndPageEdge(null);
    setShowThumbs(false);
    setShowQuickSettings(false);
    hud.bumpHudIdleTimer('start');
    autoScroll.startAutoScroll();
  }, [autoScroll, hud, nav]);

  const autoScrollSuspended =
    hasOverlayOpen ||
    autoScroll.isScrubbing ||
    autoScroll.viewportInteracting ||
    nav.loadingFiles ||
    !nav.initializedPage ||
    nav.totalPages === 0 ||
    nav.switchingEpisode;
  const autoScrollRunning = autoScroll.autoScrollActive && !autoScrollSuspended;

  const { goEpisode } = nav;
  const { stopAutoScroll } = autoScroll;

  const handleReachEndFromTicker = useCallback(() => {
    void goEpisode('next', { fromAutoScroll: true });
  }, [goEpisode]);

  const useVerticalContinuousAutoScroll =
    nav.isVertical && settings.autoScrollVerticalMode === 'continuous';
  const usePageTicker = !nav.isVertical || settings.autoScrollVerticalMode === 'page';
  const activeAutoScrollIntervalSec =
    settings.autoScrollIntervalPresets[settings.autoScrollIntervalPresetIndex];
  const activeAutoScrollVerticalSpeed =
    settings.autoScrollVerticalSpeedPresets[settings.autoScrollVerticalSpeedPresetIndex];

  const handleSafetyTimeout = useCallback(() => {
    stopAutoScroll('timeout');
  }, [stopAutoScroll]);

  usePageAutoScrollTicker({
    running: autoScrollRunning && usePageTicker,
    hudVisible: hud.hudVisible,
    progressRingRef,
    intervalSec: activeAutoScrollIntervalSec,
    spreadIndex: nav.spreadIndex,
    spreads: nav.spreads,
    startedAtRef: autoScroll.autoScrollStartedAtRef,
    onAdvancePage: nav.jumpToPage,
    onReachEnd: handleReachEndFromTicker,
    onSafetyTimeout: handleSafetyTimeout,
  });

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add('reader-viewport-lock');
    const themeMetas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
    const prevContents = themeMetas.map((meta) => meta.getAttribute('content'));
    for (const meta of themeMetas) {
      meta.setAttribute('content', '#0c0d10');
    }
    return () => {
      root.classList.remove('reader-viewport-lock');
      themeMetas.forEach((meta, idx) => {
        const prev = prevContents[idx];
        if (prev === null) meta.removeAttribute('content');
        else meta.setAttribute('content', prev);
      });
    };
  }, []);

  useEffect(() => {
    let rafId = 0;
    const resetScroll = () => {
      window.scrollTo(0, 0);
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        window.scrollTo(0, 0);
      });
    };
    const handleVisibilityChange = () => {
      if (!document.hidden) resetScroll();
    };
    resetScroll();
    window.addEventListener('orientationchange', resetScroll);
    window.addEventListener('pageshow', resetScroll);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('orientationchange', resetScroll);
      window.removeEventListener('pageshow', resetScroll);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const currentLabel =
    nav.visiblePages.length === 2 ? `${nav.visiblePages[0]}-${nav.visiblePages[1]}` : `${nav.currentPage}`;

  return (
    <div className="relative h-[var(--app-height)] w-full overflow-hidden bg-[#0c0d10] text-white">
      {nav.loadingFiles ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-white/75">
          <LoaderCircle className="h-8 w-8 animate-spin text-[var(--accent)]" />
          <span>{t('reader.loadingArchive')}</span>
        </div>
      ) : nav.filesError ? (
        <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-sm text-rose-400">
            {t('reader.loadPagesFailed', {
              message: translateError(nav.filesError, 'common.unknownError'),
            })}
          </p>
          <button
            type="button"
            onClick={nav.exitReader}
            className="rounded-full bg-white/15 px-5 py-2 text-sm font-semibold"
          >
            {t('reader.backToLibrary')}
          </button>
        </div>
      ) : nav.isVertical ? (
        <VerticalReader
          key={id}
          pages={nav.pages}
          currentPage={nav.currentPage}
          gapless={nav.isVerticalGapless}
          fitMode={settings.fitMode}
          dimensions={nav.dimensions}
          preloadBehind={settings.preloadBehind}
          preloadAhead={settings.preloadAhead}
          jumpNonce={nav.jumpNonce}
          tapTurnEnabled={settings.tapTurnEnabled}
          verticalTapDirection={settings.verticalTapDirection}
          keyboardEnabled={!hasOverlayOpen}
          autoScrollActive={autoScrollRunning && useVerticalContinuousAutoScroll}
          autoScrollSpeed={activeAutoScrollVerticalSpeed}
          onPageChange={nav.setCurrentPage}
          onPageDimensions={nav.handlePageDimensions}
          onToggleHud={hud.toggleHud}
          onReachStart={nav.handleVerticalReachStart}
          onReachEnd={nav.handleVerticalReachEnd}
          onInteractionChange={autoScroll.setViewportInteracting}
          zoomDisabled={hasOverlayOpen}
          zoomResetNonce={zoomResetNonce}
          onZoomPercentChange={handleZoomPercentChange}
        />
      ) : (
        <ReaderViewport
          pages={nav.pages}
          prevSpread={nav.prevSpread}
          currentSpread={nav.visiblePages}
          nextSpread={nav.nextSpread}
          mode={effectiveMode}
          fitMode={settings.fitMode}
          tapTurnEnabled={settings.tapTurnEnabled}
          onNext={nav.goNext}
          onPrev={nav.goPrev}
          onToggleHud={hud.toggleHud}
          onInteractionChange={autoScroll.setViewportInteracting}
          onPageDimensions={nav.handlePageDimensions}
          zoomDisabled={hasOverlayOpen}
          zoomResetNonce={zoomResetNonce}
          onZoomPercentChange={handleZoomPercentChange}
        />
      )}

      {zoomPercent > 100 && !hasOverlayOpen && (
        <button
          type="button"
          onClick={handleResetZoom}
          title={t('reader.resetZoom')}
          aria-label={t('reader.resetZoom')}
          className={`reader-float-btn absolute left-3.5 z-20 inline-flex h-[30px] items-center justify-center rounded-full px-2.5 text-[11px] font-extrabold leading-none tabular-nums transition hover:brightness-110 active:scale-95 ${
            hud.hudVisible
              ? 'bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:bottom-[calc(0.875rem+env(safe-area-inset-bottom,0px))]'
              : 'bottom-[calc(0.875rem+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {zoomPercent}%
        </button>
      )}

      {!hud.hudVisible && settings.showPageIndicator && nav.totalPages > 0 && (
        <div className="pointer-events-none absolute bottom-[calc(0.875rem+env(safe-area-inset-bottom,0px))] right-3.5 z-20 text-[12px] font-semibold leading-none text-white/60 tabular-nums [text-shadow:0_1px_4px_rgba(0,0,0,0.55)]">
          {currentLabel}
        </div>
      )}

      <EndPageOverlay
        edge={nav.endPageEdge}
        rtl={nav.rtl}
        busy={nav.switchingEpisode}
        prevPreview={adjacentPreviews.prev}
        nextPreview={adjacentPreviews.next}
        onPrevEpisode={() => void nav.goEpisode('prev')}
        onNextEpisode={() => void nav.goEpisode('next')}
        onExit={nav.exitReader}
        onDismiss={() => nav.setEndPageEdge(null)}
      />

      <ReaderTopBar
        archive={nav.archive}
        hudVisible={hud.hudVisible}
        hudFadingOut={hud.hudFadingOut}
        isBookmarked={Boolean(nav.archive?.isFavorite)}
        isFullscreen={nav.isFullscreen}
        showQuickSettings={showQuickSettings}
        onBack={nav.exitReader}
        onOpenDetails={() => {
          if (!nav.archive) return;
          openDetails(nav.archive, {
            onClose: () => {
              if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
            },
          });
        }}
        onToggleBookmark={() => {
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
          if (!nav.archive) return;
          toggleFavorite.mutate({ archiveId: id, favorite: !nav.archive.isFavorite });
        }}
        onToggleQuickSettings={() => {
          setShowThumbs(false);
          setShowQuickSettings((v) => !v);
        }}
        onToggleFullscreen={nav.toggleFullscreen}
        onSearchArtist={(artistName) =>
          navigate(`/?q=${encodeURIComponent(formatTagQuery('artist', artistName))}`)
        }
      />

      <ReaderBottomBar
        archiveId={id}
        pages={nav.pages}
        hudVisible={hud.hudVisible}
        hudFadingOut={hud.hudFadingOut}
        showThumbs={showThumbs}
        currentPage={nav.currentPage}
        totalPages={nav.totalPages}
        currentLabel={currentLabel}
        rtl={nav.rtl}
        switchingEpisode={nav.switchingEpisode}
        isVerticalContinuous={useVerticalContinuousAutoScroll}
        autoScrollActive={autoScroll.autoScrollActive}
        progressRingRef={progressRingRef}
        autoScrollIntervalPresets={settings.autoScrollIntervalPresets}
        autoScrollIntervalPresetIndex={settings.autoScrollIntervalPresetIndex}
        autoScrollVerticalSpeedPresets={settings.autoScrollVerticalSpeedPresets}
        autoScrollVerticalSpeedPresetIndex={settings.autoScrollVerticalSpeedPresetIndex}
        onScrubStart={() => autoScroll.setIsScrubbing(true)}
        onScrubEnd={() => {
          autoScroll.setIsScrubbing(false);
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
        }}
        onJumpToPage={nav.jumpToPage}
        onPrevEpisode={() => {
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
          void nav.goEpisode('prev');
        }}
        onNextEpisode={() => {
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
          void nav.goEpisode('next');
        }}
        onOpenThumbs={() => {
          setShowQuickSettings(false);
          setShowThumbs(true);
        }}
        onToggleAutoScroll={handleToggleAutoScroll}
        onSelectIntervalPreset={(index) => {
          updateSettings({ autoScrollIntervalPresetIndex: index });
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
        }}
        onSelectVerticalSpeedPreset={(index) => {
          updateSettings({ autoScrollVerticalSpeedPresetIndex: index });
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
        }}
      />

      <QuickThumbStrip
        open={showThumbs}
        archiveId={id}
        pages={nav.pages}
        visiblePages={nav.visiblePages}
        currentPage={nav.currentPage}
        rtl={nav.rtl}
        onSelectPage={nav.jumpToPage}
        onScrubCommit={nav.jumpToPage}
        onClose={() => {
          setShowThumbs(false);
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
        }}
      />

      <ReaderQuickSettingsSheet
        open={showQuickSettings}
        pages={nav.pages}
        onClose={() => {
          setShowQuickSettings(false);
          if (autoScroll.autoScrollActive) hud.bumpHudIdleTimer();
        }}
      />
    </div>
  );
}
