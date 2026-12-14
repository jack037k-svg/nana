import { useCallback, useEffect, useRef } from 'react';
import type { FitMode, VerticalTapDirection } from '@/stores/settings';
import { findCenterPageIndex, resolveVerticalStepAction } from './engine';
import { useVerticalAutoScroll } from './useVerticalAutoScroll';
import { useVerticalInput } from './useVerticalInput';
import { useVerticalLayoutAnchor } from './useVerticalLayoutAnchor';

interface UseVerticalScrollControllerOptions {
  pageCount: number;
  currentPage: number;
  jumpNonce: number;
  gapless: boolean;
  fitMode: FitMode;
  dimensionsVersion: number;
  tapTurnEnabled: boolean;
  verticalTapDirection: VerticalTapDirection;
  keyboardEnabled: boolean;
  autoScrollActive: boolean;
  autoScrollSpeed: number;
  onPageChange: (page: number) => void;
  onToggleHud: () => void;
  onReachStart: () => void;
  onReachEnd: () => void;
  onInteractionChange?: (active: boolean) => void;
}

export function useVerticalScrollController({
  pageCount,
  currentPage,
  jumpNonce,
  gapless,
  fitMode,
  dimensionsVersion,
  tapTurnEnabled,
  verticalTapDirection,
  keyboardEnabled,
  autoScrollActive,
  autoScrollSpeed,
  onPageChange,
  onToggleHud,
  onReachStart,
  onReachEnd,
  onInteractionChange,
}: UseVerticalScrollControllerOptions) {
  const scrollRafRef = useRef<number | null>(null);
  const endTriggeredRef = useRef(false);

  const latestRef = useRef({
    pageCount,
    currentPage,
    onPageChange,
    onReachStart,
    onReachEnd,
  });
  latestRef.current = {
    pageCount,
    currentPage,
    onPageChange,
    onReachStart,
    onReachEnd,
  };

  const resetEndTriggered = useCallback(() => {
    endTriggeredRef.current = false;
  }, []);

  const anchor = useVerticalLayoutAnchor({
    pageCount,
    currentPage,
    jumpNonce,
    gapless,
    fitMode,
    dimensionsVersion,
    onJumpReset: resetEndTriggered,
  });

  const jumpToTargetPage = useCallback(
    (page: number) => {
      const clamped = Math.min(Math.max(1, page), Math.max(1, latestRef.current.pageCount));
      endTriggeredRef.current = false;
      latestRef.current.onPageChange(clamped);
      anchor.lockAnchorToPage(clamped);
    },
    [anchor.lockAnchorToPage]
  );

  const triggerVerticalStep = useCallback(
    (direction: 'prev' | 'next') => {
      const scroller = anchor.scrollerRef.current;
      if (!scroller) return;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const step = resolveVerticalStepAction(
        direction,
        latestRef.current.currentPage,
        latestRef.current.pageCount,
        anchor.getPageSpan(latestRef.current.currentPage),
        scroller.scrollTop,
        scroller.clientHeight,
        maxScroll
      );

      if (step.type === 'boundary') {
        if (step.edge === 'start') latestRef.current.onReachStart();
        else latestRef.current.onReachEnd();
        return;
      }
      if (step.type === 'scroll') {
        anchor.releaseAnchorLock();
        scroller.scrollTo({ top: step.top, behavior: 'smooth' });
        return;
      }
      jumpToTargetPage(step.page);
    },
    [anchor.getPageSpan, anchor.releaseAnchorLock, anchor.scrollerRef, jumpToTargetPage]
  );

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  // Sync active page on user / continuous scroll using viewport centerline binary search
  const handleScroll = useCallback(() => {
    const scroller = anchor.scrollerRef.current;
    if (!scroller) return;

    const prog = anchor.programmaticTargetRef.current;
    if (prog) {
      if (performance.now() <= prog.expiresAt && Math.abs(scroller.scrollTop - prog.top) <= 2) {
        anchor.lastScrollHeightRef.current = scroller.scrollHeight;
        return;
      }
      anchor.programmaticTargetRef.current = null;
    }

    if (anchor.anchorLockRef.current !== null) {
      if (
        anchor.lastScrollHeightRef.current > 0 &&
        Math.abs(scroller.scrollHeight - anchor.lastScrollHeightRef.current) >= 0.5
      ) {
        anchor.lastScrollHeightRef.current = scroller.scrollHeight;
        anchor.alignToPage(anchor.anchorLockRef.current);
        return;
      }
      anchor.anchorLockRef.current = null;
    }

    anchor.lastScrollHeightRef.current = scroller.scrollHeight;

    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = anchor.scrollerRef.current;
      if (!el || anchor.anchorLockRef.current !== null) return;
      const count = latestRef.current.pageCount;
      if (count <= 0) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const centerY = el.scrollTop + el.clientHeight / 2;
      const nextPage = findCenterPageIndex(count, anchor.getPageSpan, centerY, el.scrollTop, maxScroll);
      if (nextPage !== latestRef.current.currentPage) {
        latestRef.current.onPageChange(nextPage);
      }
    });
  }, [
    anchor.alignToPage,
    anchor.anchorLockRef,
    anchor.getPageSpan,
    anchor.lastScrollHeightRef,
    anchor.programmaticTargetRef,
    anchor.scrollerRef,
  ]);

  useVerticalAutoScroll({
    scrollerRef: anchor.scrollerRef,
    active: autoScrollActive,
    speed: autoScrollSpeed,
    pageCount,
    endTriggeredRef,
    releaseAnchorLock: anchor.releaseAnchorLock,
    onReachEnd,
  });

  const inputHandlers = useVerticalInput({
    scrollerRef: anchor.scrollerRef,
    keyboardEnabled,
    tapTurnEnabled,
    verticalTapDirection,
    releaseAnchorLock: anchor.releaseAnchorLock,
    triggerVerticalStep,
    onToggleHud,
    onReachStart,
    onReachEnd,
    onInteractionChange,
  });

  return {
    scrollerRef: anchor.scrollerRef,
    columnRef: anchor.columnRef,
    topSpacerRef: anchor.topSpacerRef,
    layoutMetrics: anchor.layoutMetrics,
    registerPageRef: anchor.registerPageRef,
    handlePageImageLoaded: anchor.handlePageImageLoaded,
    scrollerHandlers: {
      onScroll: handleScroll,
      ...inputHandlers,
    },
  };
}
