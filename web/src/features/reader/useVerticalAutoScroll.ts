import type React from 'react';
import { useEffect, useRef } from 'react';
import { computeShortArchiveAutoScrollThreshold } from './engine';

interface UseVerticalAutoScrollOptions {
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  active: boolean;
  speed: number;
  pageCount: number;
  endTriggeredRef: React.RefObject<boolean>;
  releaseAnchorLock: () => void;
  onReachEnd: () => void;
}

export function useVerticalAutoScroll({
  scrollerRef,
  active,
  speed,
  pageCount,
  endTriggeredRef,
  releaseAnchorLock,
  onReachEnd,
}: UseVerticalAutoScrollOptions) {
  const latestRef = useRef({ pageCount, onReachEnd });
  useEffect(() => {
    latestRef.current = { pageCount, onReachEnd };
  });

  useEffect(() => {
    if (!active) {
      endTriggeredRef.current = false;
      return;
    }
    const scroller = scrollerRef.current;
    if (!scroller) return;

    releaseAnchorLock();

    let rafId = 0;
    let lastTs = 0;
    let subPixelAcc = 0;
    let shortScrollAcc = 0;

    const step = (ts: number) => {
      if (lastTs === 0) {
        lastTs = ts;
        rafId = requestAnimationFrame(step);
        return;
      }
      const dtSec = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;

      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll <= 0) {
        if (latestRef.current.pageCount > 0 && scroller.clientHeight > 0) {
          shortScrollAcc += speed * dtSec;
          if (shortScrollAcc >= computeShortArchiveAutoScrollThreshold(scroller.clientHeight)) {
            if (!endTriggeredRef.current) {
              endTriggeredRef.current = true;
              latestRef.current.onReachEnd();
            }
            return;
          }
        }
        rafId = requestAnimationFrame(step);
        return;
      }

      shortScrollAcc = 0;
      if (scroller.scrollTop >= maxScroll - 2) {
        if (!endTriggeredRef.current) {
          endTriggeredRef.current = true;
          latestRef.current.onReachEnd();
        }
        return;
      }

      subPixelAcc += speed * dtSec;
      const wholePx = Math.floor(subPixelAcc);
      if (wholePx >= 1) {
        subPixelAcc -= wholePx;
        scroller.scrollTop += wholePx;
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [active, speed, pageCount, scrollerRef, endTriggeredRef, releaseAnchorLock]);
}
