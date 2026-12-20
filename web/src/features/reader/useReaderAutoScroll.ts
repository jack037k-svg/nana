import { useCallback, useEffect, useRef, useState } from 'react';
import { AUTO_SCROLL_MAX_MS, ReaderWakeLockController } from './wakeLock';

export { AUTO_SCROLL_MAX_MS };

interface UseReaderAutoScrollOptions {
  archiveId: string;
  keepScreenAwake: boolean;
}

export function useReaderAutoScroll({ archiveId, keepScreenAwake }: UseReaderAutoScrollOptions) {
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [autoScrollProgress, setAutoScrollProgress] = useState(0);
  const [viewportInteracting, setViewportInteracting] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const autoScrollStartedAtRef = useRef(0);
  const wakeLockControllerRef = useRef<ReaderWakeLockController | null>(null);
  if (!wakeLockControllerRef.current) wakeLockControllerRef.current = new ReaderWakeLockController();

  const stopAutoScroll = useCallback((reason: 'manual' | 'timeout' = 'manual') => {
    setAutoScrollActive(false);
    setAutoScrollProgress(0);
    autoScrollStartedAtRef.current = 0;
    wakeLockControllerRef.current?.setAutoScrollActive(false, { reason });
  }, []);

  // Start auto-scroll synchronously inside click gesture for NoSleep video fallback
  const startAutoScroll = useCallback(() => {
    wakeLockControllerRef.current?.setAutoScrollActive(true);
    autoScrollStartedAtRef.current = Date.now();
    setAutoScrollActive(true);
  }, []);

  const notifyActivity = useCallback(() => {
    wakeLockControllerRef.current?.notifyActivity();
  }, []);

  // Reset per-archive interaction state while preserving autoScrollActive & 30-min start timestamp
  useEffect(() => {
    setViewportInteracting(false);
    setIsScrubbing(false);
  }, [archiveId]);

  useEffect(() => {
    return () => {
      wakeLockControllerRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    wakeLockControllerRef.current?.setEnabled(keepScreenAwake);
  }, [keepScreenAwake]);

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
    autoScrollProgress,
    autoScrollStartedAtRef,
    viewportInteracting,
    isScrubbing,
    setAutoScrollProgress,
    setIsScrubbing,
    setViewportInteracting,
    startAutoScroll,
    stopAutoScroll,
    notifyActivity,
  };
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
