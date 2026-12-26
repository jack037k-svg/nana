import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  THUMB_PITCH,
  THUMB_TRACK_PAD_X,
  getThumbWindow,
  isThumbPageVisible,
  shouldShiftThumbWindow,
  thumbCenterPage,
  thumbCenterScrollLeft,
  type ThumbWindow,
} from './thumbWindow';

const CLOSE_DRAG_THRESHOLD_PX = 56;

interface UseThumbStripControllerOptions {
  open: boolean;
  archiveId: string;
  totalPages: number;
  currentPage: number;
  rtl?: boolean;
  onSelectPage: (page: number) => void;
  onScrubCommit: (page: number) => void;
  onClose: () => void;
}

export function useThumbStripController({
  open,
  archiveId,
  totalPages,
  currentPage,
  rtl = false,
  onSelectPage,
  onScrubCommit,
  onClose,
}: UseThumbStripControllerOptions) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const suppressWinRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastManualScrollAtRef = useRef(0);
  const mouseDragRef = useRef<{ x: number; sl: number } | null>(null);
  const mouseDragMovedRef = useRef(false);
  const mouseDragCleanupRef = useRef<(() => void) | null>(null);
  const headerDragRef = useRef<{ y: number; t: number } | null>(null);
  const previewPageRef = useRef<number | null>(null);
  const centeredScopeRef = useRef<string | null>(null);

  const scopeKey = `${archiveId}:${open}`;
  const [fallbackState, setFallbackState] = useState<{ scope: string; map: Record<number, boolean> }>({
    scope: scopeKey,
    map: {},
  });
  const fallbackPages = fallbackState.scope === scopeKey ? fallbackState.map : {};

  const [previewState, setPreviewState] = useState<{ scope: string; page: number | null }>({
    scope: scopeKey,
    page: null,
  });
  const previewPage = open && previewState.scope === scopeKey ? previewState.page : null;

  const [winState, setWinState] = useState<{ scope: string; win: ThumbWindow }>(() => ({
    scope: scopeKey,
    win: getThumbWindow(currentPage, totalPages),
  }));
  const thumbWin =
    winState.scope === scopeKey && winState.win.end > 0
      ? winState.win
      : getThumbWindow(currentPage, totalPages);

  const latestRef = useRef({ currentPage, totalPages, rtl, thumbWin });
  useLayoutEffect(() => {
    latestRef.current = { currentPage, totalPages, rtl, thumbWin };
  });

  useEffect(() => {
    previewPageRef.current = previewPage;
  }, [previewPage]);

  const centerStrip = useCallback((page: number, mode: 'instant' | 'smooth', sync = false) => {
    suppressWinRef.current = true;
    if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = setTimeout(
      () => {
        suppressWinRef.current = false;
      },
      mode === 'instant' ? 250 : 950
    );
    const apply = () => {
      const sc = scrollerRef.current;
      if (!sc) return;
      const { totalPages: total, rtl: isRtl } = latestRef.current;
      const target = thumbCenterScrollLeft(page, total, sc.clientWidth, isRtl, THUMB_TRACK_PAD_X);
      if (mode === 'instant') sc.scrollLeft = target;
      else sc.scrollTo({ left: target, behavior: 'smooth' });
    };
    if (mode === 'instant' && sync) {
      apply();
      return;
    }
    requestAnimationFrame(apply);
  }, []);

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      mouseDragCleanupRef.current?.();
      mouseDragCleanupRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      centeredScopeRef.current = null;
      return;
    }
    if (totalPages <= 0) return;
    const initKey = `${archiveId}:${open}:${rtl}`;
    if (centeredScopeRef.current === initKey) return;
    centeredScopeRef.current = initKey;
    centerStrip(latestRef.current.currentPage, 'instant', true);
  }, [open, archiveId, rtl, totalPages, centerStrip]);

  useEffect(() => {
    if (!open || previewPageRef.current != null || totalPages <= 0) return;
    if (Date.now() - lastManualScrollAtRef.current < 1200) return;
    const sc = scrollerRef.current;
    if (!sc) return;
    if (!isThumbPageVisible(currentPage, totalPages, sc.scrollLeft, sc.clientWidth, rtl, THUMB_TRACK_PAD_X)) {
      const nextWin = getThumbWindow(currentPage, totalPages);
      const currentWin = latestRef.current.thumbWin;
      if (nextWin.start !== currentWin.start || nextWin.end !== currentWin.end) {
        setWinState({ scope: scopeKey, win: nextWin });
      }
      centerStrip(currentPage, 'smooth');
    }
  }, [currentPage, open, totalPages, rtl, scopeKey, centerStrip]);

  const handleStripScroll = () => {
    if (suppressWinRef.current || scrollRafRef.current !== null) return;
    lastManualScrollAtRef.current = Date.now();
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const sc = scrollerRef.current;
      if (!sc || suppressWinRef.current) return;
      const { totalPages: total, thumbWin: currentWin, rtl: isRtl } = latestRef.current;
      const centerPage = thumbCenterPage(
        sc.scrollLeft,
        sc.clientWidth,
        THUMB_PITCH,
        total,
        THUMB_TRACK_PAD_X,
        isRtl
      );
      if (shouldShiftThumbWindow(centerPage, currentWin)) {
        const nextWin = getThumbWindow(centerPage, total);
        if (nextWin.start !== currentWin.start || nextWin.end !== currentWin.end) {
          setWinState({ scope: scopeKey, win: nextWin });
        }
      }
    });
  };

  const handleScrollerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    mouseDragCleanupRef.current?.();
    mouseDragRef.current = { x: e.clientX, sl: e.currentTarget.scrollLeft };
    mouseDragMovedRef.current = false;
    function cleanup() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (mouseDragCleanupRef.current === cleanup) mouseDragCleanupRef.current = null;
    }
    const onMove = (ev: PointerEvent) => {
      const drag = mouseDragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.x;
      if (Math.abs(dx) > 6) mouseDragMovedRef.current = true;
      const sc = scrollerRef.current;
      if (sc) sc.scrollLeft = drag.sl - dx;
    };
    const onUp = () => {
      cleanup();
      mouseDragRef.current = null;
      setTimeout(() => {
        mouseDragMovedRef.current = false;
      }, 50);
    };
    mouseDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    headerDragRef.current = { y: e.clientY, t: performance.now() };
    const sheet = sheetRef.current;
    if (sheet) sheet.style.transition = 'none';
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Best-effort capture
    }
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = headerDragRef.current;
    const sheet = sheetRef.current;
    if (!drag || !sheet) return;
    const dy = Math.max(0, e.clientY - drag.y);
    sheet.style.transform = `translateY(${dy}px)`;
  };

  const endHeaderDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = headerDragRef.current;
    headerDragRef.current = null;
    if (!drag) return;
    const dy = Math.max(0, e.clientY - drag.y);
    const velocity = dy / Math.max(1, performance.now() - drag.t);
    if (dy > CLOSE_DRAG_THRESHOLD_PX || velocity > 0.5) {
      onClose();
      return;
    }
    const sheet = sheetRef.current;
    if (sheet) {
      sheet.style.transition = 'transform .25s ease';
      sheet.style.transform = '';
    }
  };

  const handleSelectThumb = (page: number) => {
    previewPageRef.current = null;
    setPreviewState({ scope: scopeKey, page: null });
    setWinState({ scope: scopeKey, win: getThumbWindow(page, totalPages) });
    onSelectPage(page);
  };

  const commitPreview = () => {
    const pending = previewPageRef.current;
    if (pending == null) return;
    const clamped = Math.min(Math.max(1, pending), Math.max(1, totalPages));
    previewPageRef.current = null;
    setPreviewState({ scope: scopeKey, page: null });
    onScrubCommit(clamped);
  };

  const handleScrubInput = (e: React.FormEvent<HTMLInputElement>) => {
    const v = Number(e.currentTarget.value);
    previewPageRef.current = v;
    setPreviewState({ scope: scopeKey, page: v });
    const nextWin = getThumbWindow(v, totalPages);
    const currentWin = latestRef.current.thumbWin;
    if (nextWin.start !== currentWin.start || nextWin.end !== currentWin.end) {
      setWinState({ scope: scopeKey, win: nextWin });
    }
    centerStrip(v, 'instant', true);
  };

  const handleScrubKeyUp = (e: React.KeyboardEvent<HTMLElement>) => {
    if (
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'Home' ||
      e.key === 'End' ||
      e.key === 'PageUp' ||
      e.key === 'PageDown'
    ) {
      commitPreview();
    }
  };

  const markFallback = (pageIndex: number) => {
    setFallbackState((prev) => {
      const base = prev.scope === scopeKey ? prev.map : {};
      if (base[pageIndex]) return prev;
      return { scope: scopeKey, map: { ...base, [pageIndex]: true } };
    });
  };

  return {
    scrollerRef,
    sheetRef,
    thumbWin,
    previewPage,
    fallbackPages,
    markFallback,
    handleSelectThumb,
    commitPreview,
    handleScrubInput,
    handleScrubKeyUp,
    headerDragHandlers: {
      onPointerDown: handleHeaderPointerDown,
      onPointerMove: handleHeaderPointerMove,
      onPointerUp: endHeaderDrag,
      onPointerCancel: endHeaderDrag,
    },
    scrollerHandlers: {
      onScroll: handleStripScroll,
      onPointerDown: handleScrollerPointerDown,
      onClickCapture: (e: React.MouseEvent<HTMLDivElement>) => {
        if (mouseDragMovedRef.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    },
  };
}
