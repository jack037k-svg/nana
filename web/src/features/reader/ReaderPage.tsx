import { useCallback, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { LoaderCircle, Pause } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useBookmarkToggle } from '@/queries/library';
import { useOverlays } from '@/stores/overlays';
import { useSettings, type ReadingMode } from '@/stores/settings';
import { EndPageOverlay } from './EndPageOverlay';
import { QuickThumbStrip } from './QuickThumbStrip';
import { ReaderBottomBar } from './ReaderBottomBar';
import { ReaderQuickSettingsSheet } from './ReaderQuickSettingsSheet';
import { ReaderTopBar } from './ReaderTopBar';
import { ReaderViewport } from './ReaderViewport';
import {
  usePageAutoScrollTicker,
  useReaderAutoScroll,
  useReaderHudAutoHide,
} from './useReaderAutoScroll';
import { useReaderNavigation } from './useReaderNavigation';
import { VerticalReader } from './VerticalReader';

export function ReaderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const settings = useSettings();
  const { t, translateError } = useI18n();
  const { isDetailOpen, openDetails } = useOverlays();
  const { isBookmarked, toggleBookmark } = useBookmarkToggle();

  const [showThumbs, setShowThumbs] = useState(false);
  const [thumbBust, setThumbBust] = useState(0);
  const [showQuickSettings, setShowQuickSettings] = useState(false);

  const clearEndPageRef = useRef<() => void>(() => {});
  const effectiveMode: ReadingMode = settings.readingMode;

  const handleBeforeStartAutoScroll = useCallback(() => {
    clearEndPageRef.current();
    setShowThumbs(false);
    setShowQuickSettings(false);
  }, []);

  const handleBeforeToggleHud = useCallback(() => {
    setShowThumbs(false);
  }, []);

  const autoScroll = useReaderAutoScroll({
    archiveId: id,
    keepScreenAwake: settings.keepScreenAwake,
    onBeforeStart: handleBeforeStartAutoScroll,
    onBeforeToggleHud: handleBeforeToggleHud,
  });

  const handleArchiveChange = useCallback(() => setShowThumbs(false), []);
  const handleCloseThumbs = useCallback(() => setShowThumbs(false), []);
  const handleCloseQuickSettings = useCallback(() => setShowQuickSettings(false), []);
  const handleThumbBust = useCallback(() => setThumbBust((b) => b + 1), []);

  const nav = useReaderNavigation({
    archiveId: id,
    effectiveMode,
    autoScrollActive: autoScroll.autoScrollActive,
    stopAutoScroll: autoScroll.stopAutoScroll,
    showThumbs,
    showQuickSettings,
    isDetailOpen,
    onCloseThumbs: handleCloseThumbs,
    onCloseQuickSettings: handleCloseQuickSettings,
    onThumbBust: handleThumbBust,
    onArchiveChange: handleArchiveChange,
  });

  clearEndPageRef.current = () => nav.setEndPageEdge(null);

  const hasOverlayOpen = showQuickSettings || showThumbs || isDetailOpen || Boolean(nav.endPageEdge);
  const autoScrollSuspended =
    hasOverlayOpen ||
    autoScroll.isScrubbing ||
    autoScroll.viewportInteracting ||
    nav.loadingFiles ||
    !nav.initializedPage ||
    nav.totalPages === 0 ||
    nav.switchingEpisode;
  const autoScrollRunning = autoScroll.autoScrollActive && !autoScrollSuspended;

  useReaderHudAutoHide(autoScroll, hasOverlayOpen);

  const handleReachEndFromTicker = useCallback(() => {
    void nav.goEpisode('next', { fromAutoScroll: true });
  }, [nav.goEpisode]);

  const handleSafetyTimeout = useCallback(() => {
    autoScroll.stopAutoScroll();
  }, [autoScroll.stopAutoScroll]);

  const useVerticalContinuousAutoScroll =
    nav.isVertical && settings.autoScrollVerticalMode === 'continuous';
  const usePageTicker = !nav.isVertical || settings.autoScrollVerticalMode === 'page';

  usePageAutoScrollTicker({
    running: autoScrollRunning && usePageTicker,
    intervalSec: settings.autoScrollIntervalSec,
    spreadIndex: nav.spreadIndex,
    spreads: nav.spreads,
    startedAtRef: autoScroll.autoScrollStartedAtRef,
    onProgress: autoScroll.setAutoScrollProgress,
    onAdvancePage: nav.jumpToPage,
    onReachEnd: handleReachEndFromTicker,
    onSafetyTimeout: handleSafetyTimeout,
  });

  const currentLabel =
    nav.visiblePages.length === 2 ? `${nav.visiblePages[0]}-${nav.visiblePages[1]}` : `${nav.currentPage}`;

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#0c0d10] text-white">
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
            onClick={() => navigate(-1)}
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
          autoScrollSpeed={settings.autoScrollVerticalSpeed}
          onPageChange={nav.setCurrentPage}
          onPageDimensions={nav.handlePageDimensions}
          onToggleHud={autoScroll.toggleHud}
          onReachStart={nav.handleVerticalReachStart}
          onReachEnd={nav.handleVerticalReachEnd}
          onInteractionChange={autoScroll.setViewportInteracting}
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
          onToggleHud={autoScroll.toggleHud}
          onInteractionChange={autoScroll.setViewportInteracting}
          onPageDimensions={nav.handlePageDimensions}
        />
      )}

      {!autoScroll.hudVisible && settings.showPageIndicator && nav.totalPages > 0 && (
        <div className="pointer-events-none fixed bottom-[calc(0.875rem+env(safe-area-inset-bottom,0px))] right-3.5 z-20 flex items-center gap-[5px] text-[12px] font-semibold leading-none text-white/60 tabular-nums [text-shadow:0_1px_4px_rgba(0,0,0,0.55)]">
          {autoScroll.autoScrollActive && <Pause className="h-3 w-3 fill-current text-white/45" />}
          <span>{currentLabel}</span>
        </div>
      )}

      <EndPageOverlay
        edge={nav.endPageEdge}
        rtl={nav.rtl}
        busy={nav.switchingEpisode}
        onPrevEpisode={() => void nav.goEpisode('prev')}
        onNextEpisode={() => void nav.goEpisode('next')}
        onExit={() => navigate(-1)}
        onDismiss={() => nav.setEndPageEdge(null)}
      />

      <ReaderTopBar
        archive={nav.archive}
        hudVisible={autoScroll.hudVisible}
        hudFadingOut={autoScroll.hudFadingOut}
        isBookmarked={isBookmarked(id)}
        isFullscreen={nav.isFullscreen}
        onBack={() => navigate(-1)}
        onOpenDetails={() => {
          if (!nav.archive) return;
          openDetails(nav.archive, {
            onClose: () => {
              if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
            },
          });
        }}
        onToggleBookmark={() => {
          if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
          void toggleBookmark(id, 'reader.bookmarkMissingPrompt');
        }}
        onToggleFullscreen={nav.toggleFullscreen}
      />

      <ReaderBottomBar
        hudVisible={autoScroll.hudVisible}
        hudFadingOut={autoScroll.hudFadingOut}
        showThumbs={showThumbs}
        showQuickSettings={showQuickSettings}
        currentPage={nav.currentPage}
        totalPages={nav.totalPages}
        currentLabel={currentLabel}
        rtl={nav.rtl}
        switchingEpisode={nav.switchingEpisode}
        autoScrollActive={autoScroll.autoScrollActive}
        autoScrollProgress={autoScroll.autoScrollProgress}
        onScrubStart={() => autoScroll.setIsScrubbing(true)}
        onScrubEnd={() => {
          autoScroll.setIsScrubbing(false);
          if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
        }}
        onJumpToPage={nav.jumpToPage}
        onPrevEpisode={() => {
          if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
          void nav.goEpisode('prev');
        }}
        onNextEpisode={() => {
          if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
          void nav.goEpisode('next');
        }}
        onToggleQuickSettings={() => {
          setShowThumbs(false);
          setShowQuickSettings((v) => !v);
        }}
        onOpenThumbs={() => {
          setShowQuickSettings(false);
          setShowThumbs(true);
        }}
        onToggleAutoScroll={autoScroll.toggleAutoScroll}
      />

      <QuickThumbStrip
        open={showThumbs}
        archiveId={id}
        pages={nav.pages}
        visiblePages={nav.visiblePages}
        currentPage={nav.currentPage}
        thumbBust={thumbBust}
        rtl={nav.rtl}
        onSelectPage={nav.jumpToPage}
        onScrubCommit={nav.jumpToPage}
        onClose={() => {
          setShowThumbs(false);
          if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
        }}
      />

      <ReaderQuickSettingsSheet
        open={showQuickSettings}
        pages={nav.pages}
        onClose={() => {
          setShowQuickSettings(false);
          if (autoScroll.autoScrollActive) autoScroll.bumpHudIdleTimer();
        }}
      />
    </div>
  );
}
