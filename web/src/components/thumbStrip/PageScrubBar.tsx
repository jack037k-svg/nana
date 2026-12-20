import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { api } from '@/api/client';
import type { PageItem } from '@/api/types';
import { computeScrubPageFromClientX, computeScrubPageFromKey } from './scrubMath';

const THUMB_DEBOUNCE_MS = 80;

export interface PageScrubBarProps {
  archiveId: string;
  pages: readonly PageItem[];
  value: number;
  totalPages: number;
  rtl: boolean;
  isScrubbing?: boolean;
  showThumbBubble?: boolean;
  alignBottom?: boolean;
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
  onChange: (page: number) => void;
  onKeyUp?: React.KeyboardEventHandler<HTMLElement>;
  ariaLabel: string;
}

export function PageScrubBar({
  archiveId,
  pages,
  value,
  totalPages,
  rtl,
  isScrubbing,
  showThumbBubble = true,
  alignBottom = true,
  onScrubStart,
  onScrubEnd,
  onChange,
  onKeyUp,
  ariaLabel,
}: PageScrubBarProps) {
  const [internalDragging, setInternalDragging] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastEmittedRef = useRef<number | null>(null);
  const dragging = isScrubbing ?? internalDragging;

  const clampedValue = Math.min(Math.max(1, value), Math.max(1, totalPages));
  const pct = totalPages > 1 ? ((clampedValue - 1) / (totalPages - 1)) * 100 : 0;
  const minBarPct = Math.max(pct, 2.5);
  const bubbleLeftPct = Math.min(89, Math.max(11, rtl ? 100 - pct : pct));

  const [debouncedPage, setDebouncedPage] = useState(clampedValue);
  const [fallbackPages, setFallbackPages] = useState<Record<number, boolean>>({});
  const [displayedSrc, setDisplayedSrc] = useState<string>('');
  const latestReqRef = useRef(0);

  // Reset cached bubble image state when archive changes
  useEffect(() => {
    activePointerIdRef.current = null;
    lastEmittedRef.current = null;
    draggingRef.current = false;
    setInternalDragging(false);
    setFallbackPages({});
    setDisplayedSrc('');
  }, [archiveId]);

  useEffect(() => {
    if (!showThumbBubble || !dragging) return;
    const timer = window.setTimeout(() => {
      setDebouncedPage(clampedValue);
    }, THUMB_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [clampedValue, dragging, showThumbBubble]);

  // Seed debounced page immediately when drag starts so the initial bubble shows the current page
  useEffect(() => {
    if (showThumbBubble && dragging) {
      setDebouncedPage(clampedValue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging, showThumbBubble]);

  useEffect(() => {
    if (!showThumbBubble || !dragging) return;
    const pageObj = pages[debouncedPage - 1];
    const useFallback = Boolean(fallbackPages[debouncedPage]);
    const candidateSrc = useFallback
      ? pageObj?.url ?? ''
      : api.thumbnailUrl(archiveId, { page: debouncedPage });

    if (!candidateSrc || candidateSrc === displayedSrc) return;

    const reqId = ++latestReqRef.current;
    const img = new Image();
    img.onload = () => {
      if (latestReqRef.current === reqId) {
        setDisplayedSrc(candidateSrc);
      }
    };
    img.onerror = () => {
      if (latestReqRef.current !== reqId) return;
      if (!useFallback && pageObj?.url) {
        setFallbackPages((prev) => (prev[debouncedPage] ? prev : { ...prev, [debouncedPage]: true }));
      }
    };
    img.src = candidateSrc;
  }, [archiveId, debouncedPage, displayedSrc, dragging, fallbackPages, pages, showThumbBubble]);

  const emitPageAtClientX = (clientX: number, force = false) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = computeScrubPageFromClientX(clientX, rect.left, rect.width, totalPages, rtl);
    if (force || lastEmittedRef.current !== next) {
      lastEmittedRef.current = next;
      onChange(next);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerIdRef.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
    draggingRef.current = true;
    setInternalDragging(true);
    onScrubStart?.();
    lastEmittedRef.current = null;
    emitPageAtClientX(e.clientX, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    emitPageAtClientX(e.clientX);
  };

  const finishDrag = (pointerId?: number) => {
    if (pointerId !== undefined && activePointerIdRef.current !== null && activePointerIdRef.current !== pointerId) {
      return;
    }
    if (!draggingRef.current) return;
    activePointerIdRef.current = null;
    lastEmittedRef.current = null;
    draggingRef.current = false;
    setInternalDragging(false);
    onScrubEnd?.();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer release failures
    }
    finishDrag(e.pointerId);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore synthetic pointer release failures
    }
    finishDrag(e.pointerId);
  };

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    finishDrag(e.pointerId);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const next = computeScrubPageFromKey(e.key, clampedValue, totalPages, rtl);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (next !== clampedValue) onChange(next);
  };

  if (totalPages <= 1) return null;

  return (
    <div
      className={`reader-scrub-bar relative flex h-[22px] w-full select-none ${
        alignBottom ? 'items-end pb-0.5' : 'items-center'
      }`}
    >
      {showThumbBubble && dragging && (
        <div
          className="reader-bubble-pop pointer-events-none absolute bottom-[20px] z-20 -translate-x-1/2"
          style={{ left: `${bubbleLeftPct}%` }}
        >
          <div className="reader-float-btn flex flex-col items-center gap-1 rounded-xl p-1 shadow-2xl">
            <div className="h-[81px] w-[54px] overflow-hidden rounded-lg bg-black/30">
              {displayedSrc ? (
                <img
                  src={displayedSrc}
                  alt=""
                  draggable={false}
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : null}
            </div>
            <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-extrabold leading-none text-white tabular-nums">
              {clampedValue} / {totalPages}
            </span>
          </div>
        </div>
      )}

      <div
        ref={trackRef}
        className="reader-scrub-track relative h-[6px] w-full overflow-hidden rounded-full"
        style={{
          background: 'var(--reader-scrub-track)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.42)',
        }}
      >
        <div
          className={`absolute inset-y-0 rounded-full transition-[width] duration-75 ${
            rtl ? 'right-0' : 'left-0'
          }`}
          style={{ width: `${minBarPct}%`, background: 'var(--reader-scrub-fill)' }}
        />
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-valuemin={1}
        aria-valuemax={totalPages}
        aria-valuenow={clampedValue}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        onKeyDown={handleKeyDown}
        onKeyUp={onKeyUp}
        className={`reader-scrub-hitbox absolute inset-x-0 z-10 cursor-pointer ${
          alignBottom ? '-top-1 -bottom-2.5' : '-top-2 -bottom-2'
        }`}
      />
    </div>
  );
}
