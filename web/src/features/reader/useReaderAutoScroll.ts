import { useCallback, useEffect, useRef, useState } from 'react';
import { AUTO_SCROLL_MAX_MS, ReaderWakeLockController } from './wakeLock';

export { AUTO_SCROLL_MAX_MS };

interface UseReaderAutoScrollOptions {
  archiveId: string;
  keepScreenAwake: boolean;
}

export function useReaderAutoScroll({ archiveId, keepScreenAwake }: UseReaderAutoScrollOptions) {
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [interactingArchiveId, setInteractingArchiveId] = useState<string | null>(null);
  const [scrubbingArchiveId, setScrubbingArchiveId] = useState<string | null>(null);

  const viewportInteracting = interactingArchiveId === archiveId;
  const isScrubbing = scrubbingArchiveId === archiveId;

  const autoScrollStartedAtRef = useRef(0);
  const wakeLockControllerRef = useRef<ReaderWakeLockController | null>(null);
  const keepScreenAwakeRef = useRef(keepScreenAwake);
  const autoScrollActiveRef = useRef(false);

  useEffect(() => {
    keepScreenAwakeRef.current = keepScreenAwake;
  }, [keepScreenAwake]);

  useEffect(() => {
    autoScrollActiveRef.current = autoScrollActive;
  }, [autoScrollActive]);

  // Mount-scoped controller so React StrictMode remounts never reuse a disposed instance.
  useEffect(() => {
    const controller = new ReaderWakeLockController();
    wakeLockControllerRef.current = controller;
    controller.setEnabled(keepScreenAwakeRef.current);
    if (autoScrollActiveRef.current) {
      controller.setAutoScrollActive(true);
    }
    return () => {
      controller.dispose();
      if (wakeLockControllerRef.current === controller) {
        wakeLockControllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    wakeLockControllerRef.current?.setEnabled(keepScreenAwake);
  }, [keepScreenAwake]);

  const stopAutoScroll = useCallback((reason: 'manual' | 'timeout' = 'manual') => {
    autoScrollActiveRef.current = false;
    setAutoScrollActive(false);
    autoScrollStartedAtRef.current = 0;
    wakeLockControllerRef.current?.setAutoScrollActive(false, { reason });
  }, []);

  // Start auto-scroll synchronously inside click gesture for NoSleep video fallback.
  const startAutoScroll = useCallback(() => {
    autoScrollActiveRef.current = true;
    wakeLockControllerRef.current?.setAutoScrollActive(true);
    autoScrollStartedAtRef.current = Date.now();
    setAutoScrollActive(true);
  }, []);

  const notifyActivity = useCallback(() => {
    wakeLockControllerRef.current?.notifyActivity();
  }, []);

  const setViewportInteracting = useCallback(
    (active: boolean) => {
      setInteractingArchiveId(active ? archiveId : null);
    },
    [archiveId]
  );

  const setIsScrubbing = useCallback(
    (active: boolean) => {
      setScrubbingArchiveId(active ? archiveId : null);
    },
    [archiveId]
  );

  // 30-minute hard safety stop across episodes
  useEffect(() => {
    if (!autoScrollActive) return;
    const checkCap = () => {
      if (autoScrollStartedAtRef.current > 0 && Date.now() - autoScrollStartedAtRef.current >= AUTO_SCROLL_MAX_MS) {
        stopAutoScroll('timeout');
      }
    };
    const interval = window.setInterval(checkCap, 5000);
    return () => window.clearInterval(interval);
  }, [autoScrollActive, stopAutoScroll]);

  return {
    autoScrollActive,
    autoScrollStartedAtRef,
    viewportInteracting,
    isScrubbing,
    setIsScrubbing,
    setViewportInteracting,
    startAutoScroll,
    stopAutoScroll,
    notifyActivity,
  };
}

interface UsePageAutoScrollTickerOptions {
  running: boolean;
  hudVisible: boolean;
  progressRingRef: React.RefObject<HTMLElement | null>;
  intervalSec: number;
  spreadIndex: number;
  spreads: number[][];
  startedAtRef: React.RefObject<number>;
  onAdvancePage: (page: number) => void;
  onReachEnd: () => void;
  onSafetyTimeout: () => void;
}

function writeRingDeg(el: HTMLElement | null, progress: number) {
  if (!el) return;
  const deg = Math.min(360, Math.max(0, Math.round(progress * 360)));
  el.style.setProperty('--auto-scroll-deg', `${deg}deg`);
}

export function usePageAutoScrollTicker({
  running,
  hudVisible,
  progressRingRef,
  intervalSec,
  spreadIndex,
  spreads,
  startedAtRef,
  onAdvancePage,
  onReachEnd,
  onSafetyTimeout,
}: UsePageAutoScrollTickerOptions) {
  const spreadsRef = useRef(spreads);
  const spreadIndexRef = useRef(spreadIndex);
  const hudVisibleRef = useRef(hudVisible);
  const callbacksRef = useRef({ onAdvancePage, onReachEnd, onSafetyTimeout });
  const currentProgressRef = useRef(0);

  useEffect(() => {
    spreadsRef.current = spreads;
  }, [spreads]);

  useEffect(() => {
    spreadIndexRef.current = spreadIndex;
  }, [spreadIndex]);

  useEffect(() => {
    hudVisibleRef.current = hudVisible;
    if (hudVisible) {
      writeRingDeg(progressRingRef.current, currentProgressRef.current);
    }
  }, [hudVisible, progressRingRef]);

  useEffect(() => {
    callbacksRef.current = { onAdvancePage, onReachEnd, onSafetyTimeout };
  }, [onAdvancePage, onReachEnd, onSafetyTimeout]);

  useEffect(() => {
    if (!running) {
      currentProgressRef.current = 0;
      writeRingDeg(progressRingRef.current, 0);
      return;
    }

    const intervalMs = Math.max(1000, intervalSec * 1000);
    let rafId = 0;
    let startTs = performance.now();

    const tick = (now: number) => {
      if (startedAtRef.current > 0 && Date.now() - startedAtRef.current >= AUTO_SCROLL_MAX_MS) {
        currentProgressRef.current = 0;
        writeRingDeg(progressRingRef.current, 0);
        callbacksRef.current.onSafetyTimeout();
        return;
      }

      const elapsed = now - startTs;
      if (elapsed >= intervalMs) {
        const list = spreadsRef.current;
        const idx = spreadIndexRef.current;
        if (idx < list.length - 1) {
          startTs = now;
          currentProgressRef.current = 0;
          if (hudVisibleRef.current) writeRingDeg(progressRingRef.current, 0);
          callbacksRef.current.onAdvancePage(list[idx + 1][0]);
        } else {
          currentProgressRef.current = 0;
          writeRingDeg(progressRingRef.current, 0);
          callbacksRef.current.onReachEnd();
          return;
        }
      } else {
        const progress = Math.min(1, elapsed / intervalMs);
        currentProgressRef.current = progress;
        if (hudVisibleRef.current) {
          writeRingDeg(progressRingRef.current, progress);
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [running, intervalSec, spreadIndex, startedAtRef, progressRingRef]);
}
