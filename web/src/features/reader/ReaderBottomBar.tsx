import { useRef, useState } from 'react';
import type React from 'react';
import { Play, SkipBack, SkipForward, Square } from 'lucide-react';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import { PageScrubBar } from '@/components/thumbStrip/PageScrubBar';
import {
  AUTO_SCROLL_SPEED_LABEL_KEYS,
  type AutoScrollPresetIndex,
  type AutoScrollPresetTuple,
} from '@/lib/autoScrollPresets';
import { ReaderHudBackdrop } from './ReaderHudBackdrop';

interface ReaderBottomBarProps {
  archiveId: string;
  pages: readonly PageItem[];
  hudVisible: boolean;
  hudFadingOut: boolean;
  showThumbs: boolean;
  currentPage: number;
  totalPages: number;
  currentLabel: string;
  rtl: boolean;
  switchingEpisode: boolean;
  isVerticalContinuous: boolean;
  autoScrollActive: boolean;
  progressRingRef: React.RefObject<HTMLButtonElement | null>;
  autoScrollIntervalPresets: AutoScrollPresetTuple;
  autoScrollIntervalPresetIndex: AutoScrollPresetIndex;
  autoScrollVerticalSpeedPresets: AutoScrollPresetTuple;
  autoScrollVerticalSpeedPresetIndex: AutoScrollPresetIndex;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onJumpToPage: (page: number) => void;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onOpenThumbs: () => void;
  onToggleAutoScroll: () => void;
  onSelectIntervalPreset: (index: AutoScrollPresetIndex) => void;
  onSelectVerticalSpeedPreset: (index: AutoScrollPresetIndex) => void;
}

export function ReaderBottomBar({
  archiveId,
  pages,
  hudVisible,
  hudFadingOut,
  showThumbs,
  currentPage,
  totalPages,
  currentLabel,
  rtl,
  switchingEpisode,
  isVerticalContinuous,
  autoScrollActive,
  progressRingRef,
  autoScrollIntervalPresets,
  autoScrollIntervalPresetIndex,
  autoScrollVerticalSpeedPresets,
  autoScrollVerticalSpeedPresetIndex,
  onScrubStart,
  onScrubEnd,
  onJumpToPage,
  onPrevEpisode,
  onNextEpisode,
  onOpenThumbs,
  onToggleAutoScroll,
  onSelectIntervalPreset,
  onSelectVerticalSpeedPreset,
}: ReaderBottomBarProps) {
  const { t } = useI18n();
  const scrubScope = `${archiveId}:${showThumbs}`;
  const [scrubState, setScrubState] = useState<{ scope: string; page: number | null }>({
    scope: scrubScope,
    page: null,
  });
  const scrubPage = scrubState.scope === scrubScope ? scrubState.page : null;
  const pointerScrubbingRef = useRef(false);
  const scrubPageRef = useRef<number | null>(null);

  const handleScrubStart = () => {
    pointerScrubbingRef.current = true;
    onScrubStart();
  };

  const handleScrubChange = (page: number) => {
    if (pointerScrubbingRef.current) {
      scrubPageRef.current = page;
      setScrubState({ scope: scrubScope, page });
      return;
    }
    scrubPageRef.current = null;
    setScrubState({ scope: scrubScope, page: null });
    if (page !== currentPage) onJumpToPage(page);
  };

  const handleScrubEnd = () => {
    pointerScrubbingRef.current = false;
    const committed = scrubPageRef.current;
    scrubPageRef.current = null;
    setScrubState({ scope: scrubScope, page: null });
    if (committed !== null && committed !== currentPage) {
      onJumpToPage(committed);
    }
    onScrubEnd();
  };

  const leftHandler = rtl ? onNextEpisode : onPrevEpisode;
  const rightHandler = rtl ? onPrevEpisode : onNextEpisode;
  const leftLabel = rtl ? t('reader.nextEpisodeLabel') : t('reader.prevEpisodeLabel');
  const rightLabel = rtl ? t('reader.prevEpisodeLabel') : t('reader.nextEpisodeLabel');

  return (
    <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-30 pt-7">
      <ReaderHudBackdrop edge="bottom" visible={hudVisible && !showThumbs} fadingOut={hudFadingOut} />
      <div
        className={`relative z-10 mx-auto w-full max-w-md space-y-1.5 px-3.5 pb-[calc(4px+env(safe-area-inset-bottom,0px))] ${
          hudFadingOut
            ? 'translate-y-0 opacity-0 pointer-events-none transition-opacity duration-300 ease-out'
            : hudVisible && !showThumbs
              ? 'translate-y-0 opacity-100 pointer-events-auto transition-[opacity,transform] duration-200 ease-out'
              : 'translate-y-full opacity-0 pointer-events-none transition-[opacity,transform] duration-200 ease-out'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex shrink-0 items-center gap-[6px]">
            <div className="flex shrink-0 items-center gap-[6px]">
              <button
                type="button"
                disabled={switchingEpisode}
                onClick={leftHandler}
                className="reader-float-btn flex h-[38px] w-[38px] items-center justify-center rounded-full transition hover:brightness-110 active:scale-90 disabled:opacity-50"
                title={leftLabel}
                aria-label={leftLabel}
              >
                <SkipBack className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={switchingEpisode}
                onClick={rightHandler}
                className="reader-float-btn flex h-[38px] w-[38px] items-center justify-center rounded-full transition hover:brightness-110 active:scale-90 disabled:opacity-50"
                title={rightLabel}
                aria-label={rightLabel}
              >
                <SkipForward className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenThumbs}
              className="reader-float-btn inline-flex h-[34px] min-w-[60px] shrink-0 items-center justify-center gap-0.5 rounded-full px-2.5 text-xs font-extrabold tabular-nums transition hover:brightness-110 active:scale-95"
              title={t('reader.openThumbStrip')}
              aria-label={t('reader.openThumbStrip')}
            >
              <span>{scrubPage != null ? scrubPage : currentLabel}</span>
              <span className="font-semibold opacity-60">/ {totalPages || '?'}</span>
            </button>
          </div>

          <div
            className={`inline-flex shrink-0 items-center rounded-full border p-[2px] ${
              autoScrollActive ? 'reader-float-btn' : 'border-transparent bg-transparent'
            }`}
          >
            {autoScrollActive && (
              <div className="reader-chips-expand-left inline-flex items-center gap-1 px-1">
                {isVerticalContinuous
                  ? autoScrollVerticalSpeedPresets.map((speed, idx) => {
                      const index = idx as AutoScrollPresetIndex;
                      const labelKey = AUTO_SCROLL_SPEED_LABEL_KEYS[index];
                      const selected = autoScrollVerticalSpeedPresetIndex === index;
                      return (
                        <button
                          key={index}
                          type="button"
                          onClick={() => onSelectVerticalSpeedPreset(index)}
                          title={`${speed} px/s`}
                          aria-label={`${t(labelKey)} (${speed} px/s)`}
                          aria-pressed={selected}
                          className={`h-[30px] min-w-[30px] rounded-full px-1.5 text-[11px] font-extrabold transition focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:scale-90 ${
                            selected
                              ? 'bg-[var(--accent)] text-white'
                              : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                          }`}
                        >
                          {t(labelKey)}
                        </button>
                      );
                    })
                  : autoScrollIntervalPresets.map((sec, idx) => {
                      const index = idx as AutoScrollPresetIndex;
                      const selected = autoScrollIntervalPresetIndex === index;
                      return (
                        <button
                          key={index}
                          type="button"
                          onClick={() => onSelectIntervalPreset(index)}
                          title={t('reader.autoScrollIntervalSec', { sec })}
                          aria-label={t('reader.autoScrollIntervalSec', { sec })}
                          aria-pressed={selected}
                          className={`h-[30px] min-w-[30px] rounded-full px-1.5 text-xs font-extrabold tabular-nums transition focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:scale-90 ${
                            selected
                              ? 'bg-[var(--accent)] text-white'
                              : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                          }`}
                        >
                          {sec}
                        </button>
                      );
                    })}
              </div>
            )}

            <button
              ref={progressRingRef}
              type="button"
              onClick={onToggleAutoScroll}
              style={
                autoScrollActive
                  ? {
                      background: isVerticalContinuous
                        ? 'var(--accent)'
                        : 'conic-gradient(var(--accent) var(--auto-scroll-deg, 0deg), var(--surface-3) var(--auto-scroll-deg, 0deg))',
                    }
                  : undefined
              }
              className={`flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full p-[2.5px] transition-[transform,filter] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:scale-90 ${
                autoScrollActive ? '' : 'reader-float-btn hover:brightness-110'
              }`}
              title={autoScrollActive ? t('reader.stopAutoScroll') : t('reader.startAutoScroll')}
              aria-label={autoScrollActive ? t('reader.stopAutoScroll') : t('reader.startAutoScroll')}
            >
              <span
                className={`flex h-full w-full items-center justify-center rounded-full ${
                  autoScrollActive ? 'bg-[var(--surface)] text-[var(--accent)]' : ''
                }`}
              >
                {autoScrollActive ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
              </span>
            </button>
          </div>
        </div>

        {totalPages > 1 && (
          <PageScrubBar
            archiveId={archiveId}
            pages={pages}
            value={scrubPage ?? currentPage}
            totalPages={totalPages}
            rtl={rtl}
            showThumbBubble
            alignBottom
            onScrubStart={handleScrubStart}
            onScrubEnd={handleScrubEnd}
            onChange={handleScrubChange}
            ariaLabel={t('reader.scrubPage')}
          />
        )}
      </div>
    </footer>
  );
}
