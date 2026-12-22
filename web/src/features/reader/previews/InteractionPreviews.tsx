import { useEffect, useMemo, useRef, useState } from 'react';
import { Square } from 'lucide-react';
import { useI18n } from '@/i18n';
import {
  AUTO_SCROLL_SPEED_LABEL_KEYS,
  type AutoScrollPresetIndex,
  type AutoScrollPresetTuple,
} from '@/lib/autoScrollPresets';
import type { VerticalAutoScrollMode, VerticalTapDirection } from '@/stores/settings';
import type { PrimaryReadingMode, ReadingDirection } from '../readerModeParts';
import {
  animClass,
  CleanMiniPage,
  PageCardWithBadge,
  resolvePageUrl,
  useChangeNonce,
  type PreviewAnimKind,
} from './PreviewPrimitives';

interface AutoStep {
  badge: string;
  isCover: boolean;
  pageIndices: number[];
}

export function AutoScrollPreview({
  primary,
  direction,
  spreadCoverOffset,
  verticalGapless,
  autoScrollVerticalMode,
  intervalPresets,
  selectedIntervalIndex,
  onSelectIntervalIndex,
  verticalSpeedPresets,
  selectedSpeedIndex,
  onSelectSpeedIndex,
  previewUrls,
}: {
  primary: PrimaryReadingMode;
  direction: ReadingDirection;
  spreadCoverOffset: boolean;
  verticalGapless: boolean;
  autoScrollVerticalMode: VerticalAutoScrollMode;
  intervalPresets: AutoScrollPresetTuple;
  selectedIntervalIndex: AutoScrollPresetIndex;
  onSelectIntervalIndex: (index: AutoScrollPresetIndex) => void;
  verticalSpeedPresets: AutoScrollPresetTuple;
  selectedSpeedIndex: AutoScrollPresetIndex;
  onSelectSpeedIndex: (index: AutoScrollPresetIndex) => void;
  previewUrls: readonly string[];
}) {
  const { t } = useI18n();
  const isContinuous = primary === 'vertical' && autoScrollVerticalMode === 'continuous';
  const rtl = direction === 'rtl';
  const activeIntervalSec = intervalPresets[selectedIntervalIndex];
  const activeVerticalSpeed = verticalSpeedPresets[selectedSpeedIndex];

  const sequence = useMemo<AutoStep[]>(() => {
    if (primary === 'spread') {
      if (spreadCoverOffset) {
        return [
          { badge: '1P', isCover: true, pageIndices: [0] },
          { badge: '2-3P', isCover: false, pageIndices: rtl ? [2, 1] : [1, 2] },
          { badge: '4-5P', isCover: false, pageIndices: rtl ? [4, 3] : [3, 4] },
        ];
      }
      return [
        { badge: '1-2P', isCover: false, pageIndices: rtl ? [1, 0] : [0, 1] },
        { badge: '3-4P', isCover: false, pageIndices: rtl ? [3, 2] : [2, 3] },
      ];
    }
    return [
      { badge: '1P', isCover: false, pageIndices: [0] },
      { badge: '2P', isCover: false, pageIndices: [1] },
      { badge: '3P', isCover: false, pageIndices: [2] },
    ];
  }, [primary, rtl, spreadCoverOffset]);

  const resetKey = `${primary}:${direction}:${spreadCoverOffset}:${autoScrollVerticalMode}`;
  const [stepState, setStepState] = useState({ key: resetKey, idx: 0, nonce: 0 });
  const stepIdx = stepState.key === resetKey ? stepState.idx : 0;
  const stepAnimNonce = stepState.key === resetKey ? stepState.nonce : 0;
  const progressRingRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    progressRingRef.current?.style.setProperty('--auto-scroll-deg', '0deg');
  }, [resetKey, selectedIntervalIndex, activeIntervalSec]);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    let rafId = 0;
    let lastTs = 0;
    let elapsedMs = 0;
    let scrollY = 0;

    const tick = (ts: number) => {
      if (!lastTs) lastTs = ts;
      const dt = Math.min(80, ts - lastTs);
      lastTs = ts;

      if (isContinuous) {
        if (trackRef.current) {
          const halfHeight = trackRef.current.scrollHeight / 2;
          if (halfHeight > 0) {
            const stepPx = (activeVerticalSpeed * 0.42 * dt) / 1000;
            scrollY = (scrollY + stepPx) % halfHeight;
            trackRef.current.style.transform = `translateY(-${scrollY}px)`;
          }
        }
      } else {
        const durMs = Math.max(1000, activeIntervalSec * 1000);
        elapsedMs += dt;
        if (elapsedMs >= durMs) {
          elapsedMs = 0;
          setStepState((prev) => {
            const curIdx = prev.key === resetKey ? prev.idx : 0;
            const curNonce = prev.key === resetKey ? prev.nonce : 0;
            return {
              key: resetKey,
              idx: (curIdx + 1) % sequence.length,
              nonce: curNonce + 1,
            };
          });
        }
        progressRingRef.current?.style.setProperty(
          '--auto-scroll-deg',
          `${Math.min(360, (elapsedMs / durMs) * 360).toFixed(1)}deg`
        );
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isContinuous, activeVerticalSpeed, activeIntervalSec, sequence.length, verticalGapless, resetKey]);

  const miniPill = (
    <div className="reader-float-btn absolute bottom-2 right-2 z-10 inline-flex items-center rounded-full p-[2px]">
      <div className="inline-flex items-center gap-0.5 px-1">
        {isContinuous
          ? verticalSpeedPresets.map((speed, idx) => {
              const index = idx as AutoScrollPresetIndex;
              const labelKey = AUTO_SCROLL_SPEED_LABEL_KEYS[index];
              const selected = index === selectedSpeedIndex;
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => onSelectSpeedIndex(index)}
                  title={`${speed} px/s`}
                  aria-label={`${t(labelKey)} (${speed} px/s)`}
                  aria-pressed={selected}
                  className={`h-[22px] min-w-[22px] rounded-full px-1.5 text-[10px] font-extrabold tabular-nums transition focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:scale-90 ${
                    selected ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {t(labelKey)}
                </button>
              );
            })
          : intervalPresets.map((sec, idx) => {
              const index = idx as AutoScrollPresetIndex;
              const selected = index === selectedIntervalIndex;
              return (
                <button
                  key={index}
                  type="button"
                  onClick={() => onSelectIntervalIndex(index)}
                  title={t('reader.autoScrollIntervalSec', { sec })}
                  aria-label={t('reader.autoScrollIntervalSec', { sec })}
                  aria-pressed={selected}
                  className={`h-[22px] min-w-[22px] rounded-full px-1.5 text-[10px] font-extrabold tabular-nums transition focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] active:scale-90 ${
                    selected ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {sec}
                </button>
              );
            })}
      </div>
      <span
        ref={progressRingRef}
        aria-hidden="true"
        style={{
          background: isContinuous
            ? 'var(--accent)'
            : 'conic-gradient(var(--accent) var(--auto-scroll-deg, 0deg), var(--surface-3) var(--auto-scroll-deg, 0deg))',
        }}
        className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full p-[2px]"
      >
        <span className="flex h-full w-full items-center justify-center rounded-full bg-[var(--surface)] text-[var(--accent)]">
          <Square className="h-2 w-2 fill-current" />
        </span>
      </span>
    </div>
  );

  if (isContinuous) {
    const setPages = [0, 1, 2];
    const gapPx = verticalGapless ? 0 : 6;
    return (
      <div className="relative flex h-[146px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[#16181e] dark:bg-[#0c0d10]">
        <div className="relative -mt-4 flex h-[112px] w-[104px] justify-center overflow-hidden rounded-xl border border-white/20 bg-[#141720]">
          <div ref={trackRef} className="flex flex-col items-center will-change-transform">
            {[0, 1].map((setIdx) => (
              <div
                key={setIdx}
                className="flex flex-col items-center"
                style={{ gap: `${gapPx}px`, paddingBottom: `${gapPx}px` }}
              >
                {setPages.map((pageIdx) => (
                  <PageCardWithBadge
                    key={`${setIdx}-${pageIdx}`}
                    url={resolvePageUrl(previewUrls, pageIdx)}
                    badge={`${pageIdx + 1}P`}
                    maxWidth={78}
                    maxHeight={78}
                    rounded={!verticalGapless}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        {miniPill}
      </div>
    );
  }

  const currentStep = sequence[stepIdx % sequence.length] ?? sequence[0];
  const isSpread = primary === 'spread';
  const stepAnim: PreviewAnimKind =
    stepAnimNonce === 0 ? '' : primary === 'vertical' ? 'v' : rtl ? 'r' : 'l';
  const pageMaxW = currentStep.pageIndices.length === 2 ? 64 : 98;
  const pageMaxH = currentStep.pageIndices.length === 2 ? 84 : 88;

  return (
    <div className="relative flex h-[146px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[#16181e] dark:bg-[#0c0d10]">
      <div
        className="relative -mt-4 flex h-[108px] items-center justify-center overflow-hidden rounded-xl border border-white/25 bg-[#141720] px-2"
        style={{ width: `${isSpread ? 150 : 118}px` }}
      >
        <div
          key={`step-${stepAnimNonce}`}
          className={`flex items-center justify-center gap-0.5 ${animClass(stepAnim)}`}
        >
          {currentStep.pageIndices.map((pageIdx, idx) => (
            <CleanMiniPage
              key={`${pageIdx}-${idx}`}
              url={resolvePageUrl(previewUrls, pageIdx)}
              alt={`${pageIdx + 1}P`}
              maxWidth={pageMaxW}
              maxHeight={pageMaxH}
            />
          ))}
        </div>
        <span className="reader-preview-page-badge">{currentStep.badge}</span>
        {currentStep.isCover && <span className="reader-preview-cover-badge">{t('readerPreview.cover')}</span>}
      </div>
      {miniPill}
    </div>
  );
}

export function TapPreview({
  primary,
  direction,
  tapTurnEnabled,
  verticalTapDirection,
}: {
  primary: PrimaryReadingMode;
  direction: ReadingDirection;
  tapTurnEnabled: boolean;
  verticalTapDirection: VerticalTapDirection;
}) {
  const { t } = useI18n();
  const animNonce = useChangeNonce(`${primary}:${direction}:${tapTurnEnabled}:${verticalTapDirection}`);
  const rtl = primary !== 'vertical' && direction === 'rtl';

  return (
    <div className="flex items-center justify-center rounded-xl border border-[var(--border)] bg-[#16181e] py-3 dark:bg-[#0c0d10]">
      <div
        key={`tap-${animNonce}`}
        className={`relative h-[126px] w-[156px] overflow-hidden rounded-2xl border-2 border-white/20 bg-[#141720] shadow-md ${
          animNonce > 0 ? 'reader-preview-enter-s' : ''
        }`}
      >
        <div className="relative z-10 h-full w-full">
          {!tapTurnEnabled ? (
            <div className="flex h-full w-full items-center justify-center bg-white/[0.04] px-2 text-center text-xs font-bold text-white/90">
              {t('readerPreview.toggleMenu')}
            </div>
          ) : primary === 'vertical' && verticalTapDirection === 'vertical' ? (
            <div className="flex h-full w-full flex-col text-xs font-bold">
              <div className="flex h-[30%] items-center justify-center whitespace-nowrap border-b border-dashed border-orange-300/60 bg-[#ea580c]/30 text-orange-200">
                {t('readerPreview.prevLong')}
              </div>
              <div className="flex flex-1 items-center justify-center whitespace-nowrap bg-white/[0.03] text-white/80">
                {t('readerPreview.menu')}
              </div>
              <div className="flex h-[30%] items-center justify-center whitespace-nowrap border-t border-dashed border-orange-300/60 bg-[#ea580c]/30 text-orange-200">
                {t('readerPreview.nextLong')}
              </div>
            </div>
          ) : (
            <div className="flex h-full w-full text-[11px] font-bold">
              <div className="flex w-[28%] items-center justify-center whitespace-nowrap border-r border-dashed border-orange-300/60 bg-[#ea580c]/30 text-orange-200">
                {rtl ? t('readerPreview.nextShort') : t('readerPreview.prevShort')}
              </div>
              <div className="flex flex-1 items-center justify-center whitespace-nowrap bg-white/[0.03] text-white/80">
                {t('readerPreview.menu')}
              </div>
              <div className="flex w-[28%] items-center justify-center whitespace-nowrap border-l border-dashed border-orange-300/60 bg-[#ea580c]/30 text-orange-200">
                {rtl ? t('readerPreview.prevShort') : t('readerPreview.nextShort')}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
