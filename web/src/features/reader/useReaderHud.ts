import { useCallback, useEffect, useRef, useState } from 'react';

const AUTO_SCROLL_START_HUD_HIDE_MS = 2000;
const AUTO_SCROLL_REOPEN_HUD_HIDE_MS = 3500;
const AUTO_SCROLL_HUD_FADE_MS = 300;

interface UseReaderHudOptions {
  autoScrollActive: boolean;
  hasOverlayOpen: boolean;
  isScrubbing: boolean;
  onBeforeToggleHud?: () => void;
}

export function useReaderHud({
  autoScrollActive,
  hasOverlayOpen,
  isScrubbing,
  onBeforeToggleHud,
}: UseReaderHudOptions) {
  const [hudVisible, setHudVisible] = useState(true);
  const [rawHudFadingOut, setHudFadingOut] = useState(false);
  const [hudHideDelayMs, setHudHideDelayMs] = useState(AUTO_SCROLL_START_HUD_HIDE_MS);
  const [hudActivityNonce, setHudActivityNonce] = useState(0);

  const hudFadeStartTimerRef = useRef<number | null>(null);
  const hudHideTimerRef = useRef<number | null>(null);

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

  const cancelAutoHide = useCallback(() => {
    clearHudFadeTimer();
    setHudFadingOut(false);
  }, [clearHudFadeTimer]);

  const bumpHudIdleTimer = useCallback((mode: 'start' | 'reopen' = 'reopen') => {
    setHudHideDelayMs(mode === 'start' ? AUTO_SCROLL_START_HUD_HIDE_MS : AUTO_SCROLL_REOPEN_HUD_HIDE_MS);
    setHudActivityNonce((n) => n + 1);
  }, []);

  const toggleHud = useCallback(() => {
    clearHudFadeTimer();
    setHudFadingOut(false);
    onBeforeToggleHud?.();
    const next = !hudVisible;
    setHudVisible(next);
    if (next && autoScrollActive) {
      bumpHudIdleTimer('reopen');
    }
  }, [autoScrollActive, bumpHudIdleTimer, clearHudFadeTimer, hudVisible, onBeforeToggleHud]);

  const hudHideActive = autoScrollActive && hudVisible && !hasOverlayOpen && !isScrubbing;
  const hudFadingOut = hudHideActive && rawHudFadingOut;

  useEffect(() => {
    clearHudFadeTimer();
    if (!hudHideActive) {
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
  }, [hudHideActive, hudHideDelayMs, hudActivityNonce, clearHudFadeTimer]);

  useEffect(() => clearHudFadeTimer, [clearHudFadeTimer]);

  return {
    hudVisible,
    hudFadingOut,
    toggleHud,
    bumpHudIdleTimer,
    cancelAutoHide,
  };
}
