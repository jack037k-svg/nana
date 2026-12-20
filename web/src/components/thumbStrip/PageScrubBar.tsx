import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { api } from '@/api/client';
import type { PageItem } from '@/api/types';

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
  onKeyUp?: React.KeyboardEventHandler<HTMLInputElement>;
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

  const handleStart = () => {
    setInternalDragging(true);
    onScrubStart?.();
  };

  const handleEnd = () => {
    setInternalDragging(false);
    onScrubEnd?.();
  };

  if (totalPages <= 1) return null;

  return (
    <div
      className={`relative flex h-[22px] w-full select-none ${
        alignBottom ? 'items-end pb-0.5' : 'items-center'
      }`}
      style={{ filter: 'drop-shadow(0 4px 12px rgba(0, 0, 0, 0.42))' }}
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
        className="relative h-[6px] w-full overflow-hidden rounded-full"
        style={{ background: 'var(--reader-scrub-track)', backdropFilter: 'blur(10px)' }}
      >
        <div
          className={`absolute inset-y-0 rounded-full transition-[width] duration-75 ${
            rtl ? 'right-0' : 'left-0'
          }`}
          style={{ width: `${minBarPct}%`, background: 'var(--reader-scrub-fill)' }}
        />
      </div>

      <input
        type="range"
        min={1}
        max={totalPages}
        value={clampedValue}
        dir={rtl ? 'rtl' : 'ltr'}
        onPointerDown={handleStart}
        onPointerUp={handleEnd}
        onPointerCancel={handleEnd}
        onBlur={handleEnd}
        onChange={(e) => onChange(Number(e.target.value))}
        onKeyUp={onKeyUp}
        className="reader-scrub-overlay"
        aria-label={ariaLabel}
      />
    </div>
  );
}
