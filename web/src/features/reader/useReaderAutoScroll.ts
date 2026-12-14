import { useCallback, useEffect, useRef, useState } from 'react';
import { ReaderWakeLock } from './wakeLock';

export const AUTO_SCROLL_MAX_MS = 30 * 60 * 1000; // 30 minutes
const AUTO_SCROLL_START_HUD_HIDE_MS = 2000;
const AUTO_SCROLL_REOPEN_HUD_HIDE_MS = 3500;
const AUTO_SCROLL_HUD_FADE_MS = 300;

interface UseReaderAutoScrollOptions {
  archiveId: string;
  keepScreenAwake: boolean;
  onBeforeStart: () => void;
  onBeforeToggleHud: () => void;
}

export function useReaderAutoScroll({
  archiveId,
  keepScreenAwake,
  onBeforeStart,
  onBeforeToggleHud,
}: UseReaderAutoScrollOptions) {
  const [hudVisible, setHudVisible] = useState(true);
  const [hudFadingOut, setHudFadingOut] = useState(false);
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [autoScrollProgress, setAutoScrollProgress] = useState(0);
  const [viewportInteracting, setViewportInteracting] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hudHideDelayMs, setHudHideDelayMs] = useState(AUTO_SCROLL_START_HUD_HIDE_MS);
  const [hudActivityNonce, setHudActivityNonce] = useState(0);

  const autoScrollStartedAtRef = useRef(0);
  const hudFadeStartTimerRef = useRef<number | null>(null);
  const hudHideTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<ReaderWakeLock | null>(null);
  if (!wakeLockRef.current) wakeLockRef.current = new ReaderWakeLock();

  const clearHudFadeTimer = useCallback(() => {
    if (hudFadeStartTimerRef.current !== null) {
      window.clearTimeout(hudFadeStartTimerRef.current);
      hudFadeStartTimerRef.current = null;
    }
    if (hudHideTimerRef.current !== null) {
      window.clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
  }, []);

  const stopAutoScroll = useCallback(() => {
    clearHudFadeTimer();
    setHudFadingOut(false);
    setAutoScrollActive(false);
    setAutoScrollProgress(0);
    autoScrollStartedAtRef.current = 0;
    wakeLockRef.current?.release();
  }, [clearHudFadeTimer]);

  // Reset per-archive interaction state while preserving autoScrollActive & 30-min start timestamp
  useEffect(() => {
    setViewportInteracting(false);
    setIsScrubbing(false);
  }, [archiveId]);

  useEffect(() => {
    return () => {
      clearHudFadeTimer();
      wakeLockRef.current?.release();
    };
  }, [clearHudFadeTimer]);

  useEffect(() => {
    if (keepScreenAwake && autoScrollActive) {
      wakeLockRef.current?.acquire();
    } else {
      wakeLockRef.current?.release();
    }
  }, [keepScreenAwake, autoScrollActive]);

  const bumpHudIdleTimer = useCallback(() => {
    setHudHideDelayMs(AUTO_SCROLL_REOPEN_HUD_HIDE_MS);
    setHudActivityNonce((n) => n + 1);
  }, []);

  // Toggle auto-scroll synchronously inside click gesture for NoSleep video fallback
  const toggleAutoScroll = useCallback(() => {
    if (autoScrollActive) {
      stopAutoScroll();
      return;
    }
    wakeLockRef.current?.acquire();
    autoScrollStartedAtRef.current = Date.now();
    onBeforeStart();
    setHudHideDelayMs(AUTO_SCROLL_START_HUD_HIDE_MS);
    setHudActivityNonce((n) => n + 1);
    setAutoScrollActive(true);
  }, [autoScrollActive, onBeforeStart, stopAutoScroll]);

  // 30-minute hard safety stop across episodes
  useEffect(() => {
    if (!autoScrollActive) return;
    const checkCap = () => {
      if (autoScrollStartedAtRef.current > 0 && Date.now() - autoScrollStartedAtRef.current >= AUTO_SCROLL_MAX_MS) {
        stopAutoScroll();
      }
    };
    const interval = window.setInterval(checkCap, 5000);
    return () => window.clearInterval(interval);
  }, [autoScrollActive, stopAutoScroll]);

  const toggleHud = useCallback(() => {
    clearHudFadeTimer();
    setHudFadingOut(false);
    onBeforeToggleHud();
    setHudVisible((prev) => {
      const next = !prev;
      if (next && autoScrollActive) {
        setHudHideDelayMs(AUTO_SCROLL_REOPEN_HUD_HIDE_MS);
        setHudActivityNonce((n) => n + 1);
      }
      return next;
    });
  }, [autoScrollActive, clearHudFadeTimer, onBeforeToggleHud]);

  return {
    hudVisible,
    setHudVisible,
    hudFadingOut,
    setHudFadingOut,
    hudHideDelayMs,
    hudActivityNonce,
    hudFadeStartTimerRef,
    hudHideTimerRef,
    clearHudFadeTimer,
    autoScrollActive,
    autoScrollProgress,
    autoScrollStartedAtRef,
    viewportInteracting,
    isScrubbing,
    setAutoScrollProgress,
    setIsScrubbing,
    setViewportInteracting,
    toggleAutoScroll,
    stopAutoScroll,
    toggleHud,
    bumpHudIdleTimer,
  };
}

export function useReaderHudAutoHide(
  ctrl: ReturnType<typeof useReaderAutoScroll>,
  hasOverlayOpen: boolean
) {
  const {
    autoScrollActive,
    hudVisible,
    isScrubbing,
    hudHideDelayMs,
    hudActivityNonce,
    clearHudFadeTimer,
    setHudFadingOut,
    setHudVisible,
    hudFadeStartTimerRef,
    hudHideTimerRef,
  } = ctrl;

  useEffect(() => {
    clearHudFadeTimer();
    setHudFadingOut(false);
    if (!autoScrollActive || !hudVisible || hasOverlayOpen || isScrubbing) {
      return;
    }

    const fadeStartMs = Math.max(0, hudHideDelayMs - AUTO_SCROLL_HUD_FADE_MS - 50);
    hudFadeStartTimerRef.current = window.setTimeout(() => {
      setHudFadingOut(true);
      hudFadeStartTimerRef.current = null;
    }, fadeStartMs);
    hudHideTimerRef.current = window.setTimeout(() => {
      setHudVisible(false);
      setHudFadingOut(false);
      hudHideTimerRef.current = null;
    }, hudHideDelayMs);

    return () => clearHudFadeTimer();
  }, [
    autoScrollActive,
    hudVisible,
    hasOverlayOpen,
    isScrubbing,
    hudHideDelayMs,
    hudActivityNonce,
    clearHudFadeTimer,
    setHudFadingOut,
    setHudVisible,
    hudFadeStartTimerRef,
    hudHideTimerRef,
  ]);
}

interface UsePageAutoScrollTickerOptions {
  running: boolean;
  intervalSec: number;
  spreadIndex: number;
  spreads: number[][];
  startedAtRef: React.RefObject<number>;
  onProgress: (progress: number) => void;
  onAdvancePage: (page: number) => void;
  onReachEnd: () => void;
  onSafetyTimeout: () => void;
}

export function usePageAutoScrollTicker({
  running,
  intervalSec,
  spreadIndex,
  spreads,
  startedAtRef,
  onProgress,
  onAdvancePage,
  onReachEnd,
  onSafetyTimeout,
}: UsePageAutoScrollTickerOptions) {
  useEffect(() => {
    if (!running) {
      onProgress(0);
      return;
    }

    const intervalMs = Math.max(1000, intervalSec * 1000);
    let rafId = 0;
    let startTs = performance.now();

    const tick = (now: number) => {
      if (startedAtRef.current > 0 && Date.now() - startedAtRef.current >= AUTO_SCROLL_MAX_MS) {
        onSafetyTimeout();
        return;
      }

      const elapsed = now - startTs;
      if (elapsed >= intervalMs) {
        if (spreadIndex < spreads.length - 1) {
          startTs = now;
          onProgress(0);
          onAdvancePage(spreads[spreadIndex + 1][0]);
        } else {
          onProgress(0);
          onReachEnd();
          return;
        }
      } else {
        onProgress(Math.min(1, elapsed / intervalMs));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    running,
    intervalSec,
    spreadIndex,
    spreads,
    startedAtRef,
    onProgress,
    onAdvancePage,
    onReachEnd,
    onSafetyTimeout,
  ]);
}
