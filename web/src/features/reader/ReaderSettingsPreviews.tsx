import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/i18n';
import type { FitMode, VerticalAutoScrollMode, VerticalTapDirection } from '@/stores/settings';
import type { PrimaryReadingMode, ReadingDirection } from './readerModeParts';

export const MAX_PREVIEW_PAGES = 5;

type PreviewAnimKind = '' | 'r' | 'l' | 'v' | 's';

function animClass(kind: PreviewAnimKind): string {
  switch (kind) {
    case 'r':
      return 'reader-preview-enter-r';
    case 'l':
      return 'reader-preview-enter-l';
    case 'v':
      return 'reader-preview-enter-v';
    case 's':
      return 'reader-preview-enter-s';
    default:
      return '';
  }
}

function resolvePageUrl(urls: readonly string[], pageIndex: number): string | null {
  if (urls.length === 0) return null;
  return urls[pageIndex % urls.length] ?? null;
}

function NaturalPageImage({
  url,
  alt,
  maxWidth,
  maxHeight,
  className = '',
}: {
  url: string | null;
  alt: string;
  maxWidth: number;
  maxHeight: number;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImg = Boolean(url) && failedUrl !== url;

  if (showImg && url) {
    return (
      <img
        src={url}
        alt={alt}
        draggable={false}
        decoding="async"
        onError={() => setFailedUrl(url)}
        style={{ maxWidth: `${maxWidth}px`, maxHeight: `${maxHeight}px` }}
        className={`block h-auto w-auto select-none ${className}`}
      />
    );
  }

  const fallbackW = Math.min(maxWidth, Math.max(36, Math.round(maxHeight * 0.65)));
  return (
    <div
      aria-hidden="true"
      style={{ width: `${fallbackW}px`, height: `${maxHeight}px` }}
      className={`flex flex-col justify-between bg-gradient-to-b from-[#252a36] to-[#1a1e28] p-2 ${className}`}
    >
      <div className="space-y-1.5 pt-4">
        <div className="h-1.5 w-3/4 rounded-full bg-white/12" />
        <div className="h-1.5 w-1/2 rounded-full bg-white/8" />
      </div>
      <div className="h-8 w-full rounded bg-white/6" />
    </div>
  );
}

function PageCardWithBadge({
  url,
  badge,
  maxWidth,
  maxHeight,
  rounded = true,
  dim = false,
}: {
  url: string | null;
  badge: string;
  maxWidth: number;
  maxHeight: number;
  rounded?: boolean;
  dim?: boolean;
}) {
  return (
    <div
      className={`relative inline-flex shrink-0 overflow-hidden border border-white/15 bg-[#141720] shadow-md transition-all duration-300 ${
        rounded ? 'rounded-[5px]' : 'rounded-none'
      } ${dim ? 'opacity-50' : ''}`}
    >
      <NaturalPageImage url={url} alt={badge} maxWidth={maxWidth} maxHeight={maxHeight} />
      <span className="reader-preview-page-badge">{badge}</span>
    </div>
  );
}

function CleanMiniPage({
  url,
  alt,
  maxWidth,
  maxHeight,
}: {
  url: string | null;
  alt: string;
  maxWidth: number;
  maxHeight: number;
}) {
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-[3px] shadow-sm">
      <NaturalPageImage url={url} alt={alt} maxWidth={maxWidth} maxHeight={maxHeight} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Mode Preview (S1 / M1 / V1)                                        */
/* ------------------------------------------------------------------ */

export function ModePreview({
  primary,
  direction,
  spreadCoverOffset,
  verticalGapless,
  previewUrls,
}: {
  primary: PrimaryReadingMode;
  direction: ReadingDirection;
  spreadCoverOffset: boolean;
  verticalGapless: boolean;
  previewUrls: readonly string[];
}) {
  const { t } = useI18n();
  const prevRef = useRef({ primary, direction, spreadCoverOffset });
  const [animState, setAnimState] = useState<{ kind: PreviewAnimKind; key: number }>({ kind: '', key: 0 });

  useEffect(() => {
    const prev = prevRef.current;
    let nextKind: PreviewAnimKind = '';
    if (prev.primary !== primary) {
      nextKind = primary === 'vertical' ? 'v' : 's';
    } else if (prev.direction !== direction && primary !== 'vertical') {
      nextKind = direction === 'rtl' ? 'r' : 'l';
    } else if (prev.spreadCoverOffset !== spreadCoverOffset && primary === 'spread') {
      nextKind = 's';
    }
    prevRef.current = { primary, direction, spreadCoverOffset };
    if (nextKind) {
      setAnimState((s) => ({ kind: nextKind, key: s.key + 1 }));
    }
  }, [primary, direction, spreadCoverOffset]);

  const rtl = direction === 'rtl';
  const p1 = resolvePageUrl(previewUrls, 0);
  const p2 = resolvePageUrl(previewUrls, 1);
  const p3 = resolvePageUrl(previewUrls, 2);
  const p4 = resolvePageUrl(previewUrls, 3);

  return (
    <div className="relative flex h-[146px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[#16181e] dark:bg-[#0c0d10]">
      {primary === 'single' && (
        <div
          key={`single-${animState.key}`}
          className={`flex w-full items-center justify-center gap-3 px-3 ${animClass(animState.kind)}`}
        >
          <div className="flex min-w-0 flex-1 justify-end">
            {rtl ? <PageCardWithBadge url={p2} badge="2P" maxWidth={78} maxHeight={90} dim /> : null}
          </div>
          <PageCardWithBadge url={p1} badge="1P" maxWidth={132} maxHeight={118} />
          <div className="flex min-w-0 flex-1 justify-start">
            {!rtl ? <PageCardWithBadge url={p2} badge="2P" maxWidth={78} maxHeight={90} dim /> : null}
          </div>
        </div>
      )}

      {primary === 'spread' && (() => {
        const frame1 = (
          <div className="relative flex h-[118px] w-[142px] max-w-[46%] flex-1 items-center justify-center gap-0.5 overflow-hidden rounded-xl border border-white/40 bg-[#141720] px-1.5">
            {spreadCoverOffset ? (
              <CleanMiniPage url={p1} alt="1P" maxWidth={118} maxHeight={94} />
            ) : rtl ? (
              <>
                <CleanMiniPage url={p2} alt="2P" maxWidth={58} maxHeight={90} />
                <CleanMiniPage url={p1} alt="1P" maxWidth={58} maxHeight={90} />
              </>
            ) : (
              <>
                <CleanMiniPage url={p1} alt="1P" maxWidth={58} maxHeight={90} />
                <CleanMiniPage url={p2} alt="2P" maxWidth={58} maxHeight={90} />
              </>
            )}
            <span className="reader-preview-page-badge">{spreadCoverOffset ? '1P' : '1-2P'}</span>
            {spreadCoverOffset && <span className="reader-preview-cover-badge">{t('readerPreview.cover')}</span>}
          </div>
        );

        const frame2 = (
          <div className="relative flex h-[118px] w-[142px] max-w-[46%] flex-1 items-center justify-center gap-0.5 overflow-hidden rounded-xl border border-white/20 bg-[#141720] px-1.5">
            {spreadCoverOffset ? (
              rtl ? (
                <>
                  <CleanMiniPage url={p3} alt="3P" maxWidth={58} maxHeight={90} />
                  <CleanMiniPage url={p2} alt="2P" maxWidth={58} maxHeight={90} />
                </>
              ) : (
                <>
                  <CleanMiniPage url={p2} alt="2P" maxWidth={58} maxHeight={90} />
                  <CleanMiniPage url={p3} alt="3P" maxWidth={58} maxHeight={90} />
                </>
              )
            ) : rtl ? (
              <>
                <CleanMiniPage url={p4} alt="4P" maxWidth={58} maxHeight={90} />
                <CleanMiniPage url={p3} alt="3P" maxWidth={58} maxHeight={90} />
              </>
            ) : (
              <>
                <CleanMiniPage url={p3} alt="3P" maxWidth={58} maxHeight={90} />
                <CleanMiniPage url={p4} alt="4P" maxWidth={58} maxHeight={90} />
              </>
            )}
            <span className="reader-preview-page-badge">{spreadCoverOffset ? '2-3P' : '3-4P'}</span>
          </div>
        );

        return (
          <div
            key={`spread-${animState.key}`}
            className={`flex w-full items-center justify-center gap-2.5 px-3 ${animClass(animState.kind)}`}
          >
            {rtl ? (
              <>
                {frame2}
                {frame1}
              </>
            ) : (
              <>
                {frame1}
                {frame2}
              </>
            )}
          </div>
        );
      })()}

      {primary === 'vertical' && (
        <div
          key={`vertical-${animState.key}`}
          className={`flex flex-col items-center self-start pt-2.5 transition-[gap] duration-300 ${animClass(animState.kind)}`}
          style={{ gap: `${verticalGapless ? 0 : 8}px` }}
        >
          <PageCardWithBadge url={p1} badge="1P" maxWidth={96} maxHeight={86} rounded={!verticalGapless} />
          <PageCardWithBadge url={p2} badge="2P" maxWidth={96} maxHeight={86} rounded={!verticalGapless} />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Fit Preview (F1)                                                   */
/* ------------------------------------------------------------------ */

function getViewportAspectRatio(): number {
  if (typeof window === 'undefined' || window.innerHeight <= 0) {
    return 16 / 9;
  }
  const raw = window.innerWidth / window.innerHeight;
  return Math.min(2.4, Math.max(0.45, raw));
}

export function FitPreview({
  fitMode,
  previewUrls,
}: {
  fitMode: FitMode;
  previewUrls: readonly string[];
}) {
  const { t } = useI18n();
  const p1 = resolvePageUrl(previewUrls, 0);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [viewportRatio, setViewportRatio] = useState<number>(getViewportAspectRatio);
  const prevFitRef = useRef(fitMode);
  const [animNonce, setAnimNonce] = useState(0);

  useEffect(() => {
    const onResize = () => setViewportRatio(getViewportAspectRatio());
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (prevFitRef.current !== fitMode) {
      prevFitRef.current = fitMode;
      setAnimNonce((n) => n + 1);
    }
  }, [fitMode]);

  const maxFrameW = 220;
  const maxFrameH = 108;
  const frameW =
    viewportRatio >= maxFrameW / maxFrameH ? maxFrameW : Math.round(maxFrameH * viewportRatio);
  const frameH =
    viewportRatio >= maxFrameW / maxFrameH ? Math.round(maxFrameW / viewportRatio) : maxFrameH;

  const showImg = Boolean(p1) && failedUrl !== p1;

  const frameBorderClass =
    fitMode === 'height'
      ? 'border-y-2 border-y-[#ea580c] border-x-2 border-x-white/25'
      : fitMode === 'width'
        ? 'border-x-2 border-x-[#ea580c] border-y-2 border-y-white/25'
        : 'border-2 border-[#ea580c]/80';

  const imgFitClass =
    fitMode === 'height'
      ? 'm-auto h-full w-auto max-w-none shrink-0'
      : fitMode === 'width'
        ? 'm-auto w-full h-auto max-h-none shrink-0'
        : 'm-auto max-h-full max-w-full h-auto w-auto object-contain';

  const fallbackBoxStyle =
    fitMode === 'height'
      ? { width: `${Math.round(frameH * 0.65)}px`, height: `${frameH}px` }
      : fitMode === 'width'
        ? { width: `${frameW}px`, height: `${Math.round(frameW * 1.4)}px` }
        : { width: `${Math.min(frameW - 12, Math.round(frameH * 0.65))}px`, height: `${Math.round(frameH * 0.85)}px` };

  return (
    <div className="flex h-[130px] w-full items-center justify-center overflow-hidden rounded-xl border border-[var(--border)] bg-[#16181e] dark:bg-[#0c0d10]">
      <div
        style={{ width: `${frameW}px`, height: `${frameH}px` }}
        className={`relative flex overflow-hidden rounded-lg bg-[#090a0d] transition-colors duration-200 ${frameBorderClass}`}
      >
        {showImg && p1 ? (
          <img
            key={`fit-${animNonce}`}
            src={p1}
            alt={t('readerPreview.fitAlt')}
            draggable={false}
            decoding="async"
            onError={() => setFailedUrl(p1)}
            className={`block select-none ${imgFitClass} ${animNonce > 0 ? 'reader-preview-enter-s' : ''}`}
          />
        ) : (
          <div
            aria-hidden="true"
            style={fallbackBoxStyle}
            className="m-auto flex shrink-0 flex-col justify-between bg-gradient-to-b from-[#252a36] to-[#1a1e28] p-2 transition-all duration-300"
          >
            <div className="space-y-1.5 pt-4">
              <div className="h-1.5 w-3/4 rounded-full bg-white/12" />
              <div className="h-1.5 w-1/2 rounded-full bg-white/8" />
            </div>
            <div className="h-8 w-full rounded bg-white/6" />
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Auto-Scroll Preview (A2)                                           */
/* ------------------------------------------------------------------ */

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

  const [stepIdx, setStepIdx] = useState(0);
  const [stepAnimNonce, setStepAnimNonce] = useState(0);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setStepIdx(0);
    setStepAnimNonce(0);
    if (progressBarRef.current) {
      progressBarRef.current.style.transform = 'scaleX(0)';
    }
  }, [primary, direction, spreadCoverOffset, autoScrollVerticalMode]);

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
          setStepIdx((i) => (i + 1) % sequence.length);
          setStepAnimNonce((n) => n + 1);
        }
        if (progressBarRef.current) {
          progressBarRef.current.style.transform = `scaleX(${Math.min(1, elapsedMs / durMs)})`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isContinuous, autoScrollVerticalSpeed, autoScrollIntervalSec, sequence.length, verticalGapless]);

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

/* ------------------------------------------------------------------ */
/* Tap Preview (T1)                                                   */
/* ------------------------------------------------------------------ */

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
  const prevRef = useRef({ primary, direction, tapTurnEnabled, verticalTapDirection });
  const [animNonce, setAnimNonce] = useState(0);

  useEffect(() => {
    const prev = prevRef.current;
    if (
      prev.primary !== primary ||
      prev.direction !== direction ||
      prev.tapTurnEnabled !== tapTurnEnabled ||
      prev.verticalTapDirection !== verticalTapDirection
    ) {
      prevRef.current = { primary, direction, tapTurnEnabled, verticalTapDirection };
      setAnimNonce((n) => n + 1);
    }
  }, [primary, direction, tapTurnEnabled, verticalTapDirection]);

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
