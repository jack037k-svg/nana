import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/i18n';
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
  autoScrollIntervalSec,
  autoScrollVerticalSpeed,
  previewUrls,
}: {
  primary: PrimaryReadingMode;
  direction: ReadingDirection;
  spreadCoverOffset: boolean;
  verticalGapless: boolean;
  autoScrollVerticalMode: VerticalAutoScrollMode;
  autoScrollIntervalSec: number;
  autoScrollVerticalSpeed: number;
  previewUrls: readonly string[];
}) {
  const { t } = useI18n();
  const isContinuous = primary === 'vertical' && autoScrollVerticalMode === 'continuous';
  const rtl = direction === 'rtl';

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
  const progressBarRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = 'scaleX(0)';
    }
  }, [resetKey]);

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
            const stepPx = (autoScrollVerticalSpeed * 0.42 * dt) / 1000;
            scrollY = (scrollY + stepPx) % halfHeight;
            trackRef.current.style.transform = `translateY(-${scrollY}px)`;
          }
        }
      } else {
        const durMs = Math.max(1000, autoScrollIntervalSec * 1000);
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
        if (progressBarRef.current) {
          progressBarRef.current.style.transform = `scaleX(${Math.min(1, elapsedMs / durMs)})`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isContinuous, autoScrollVerticalSpeed, autoScrollIntervalSec, sequence.length, verticalGapless, resetKey]);

  if (isContinuous) {
    const setPages = [0, 1, 2];
    const gapPx = verticalGapless ? 0 : 6;
    return (
      <div className="relative flex h-[146px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[#16181e] dark:bg-[#0c0d10]">
        <div className="relative flex h-[126px] w-[112px] justify-center overflow-hidden rounded-xl border border-white/20 bg-[#141720]">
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
                    maxWidth={84}
                    maxHeight={84}
                    rounded={!verticalGapless}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const currentStep = sequence[stepIdx % sequence.length] ?? sequence[0];
  const isSpread = primary === 'spread';
  const stepAnim: PreviewAnimKind =
    stepAnimNonce === 0 ? '' : primary === 'vertical' ? 'v' : rtl ? 'r' : 'l';
  const pageMaxW = currentStep.pageIndices.length === 2 ? 74 : 114;
  const pageMaxH = currentStep.pageIndices.length === 2 ? 94 : 98;

  return (
    <div className="relative flex h-[146px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[#16181e] dark:bg-[#0c0d10]">
      <div
        className="relative flex h-[124px] items-center justify-center overflow-hidden rounded-xl border border-white/25 bg-[#141720] px-2"
        style={{ width: `${isSpread ? 168 : 132}px` }}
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
        <div className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
          <div
            ref={progressBarRef}
            className="h-full w-full origin-left bg-[#ea580c] will-change-transform"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </div>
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
