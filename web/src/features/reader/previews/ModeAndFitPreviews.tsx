import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n';
import type { FitMode } from '@/stores/settings';
import type { PrimaryReadingMode, ReadingDirection } from '../readerModeParts';
import {
  animClass,
  CleanMiniPage,
  PageCardWithBadge,
  PreviewFallbackPage,
  resolvePageUrl,
  useChangeNonce,
  type PreviewAnimKind,
} from './PreviewPrimitives';

function SpreadPreviewFrame({
  pageIndices,
  badge,
  coverLabel,
  highlight,
  previewUrls,
}: {
  pageIndices: readonly number[];
  badge: string;
  coverLabel?: string;
  highlight: boolean;
  previewUrls: readonly string[];
}) {
  const isSingle = pageIndices.length === 1;
  return (
    <div
      className={`relative flex h-[118px] w-[142px] max-w-[46%] flex-1 items-center justify-center gap-0.5 overflow-hidden rounded-xl border bg-[#141720] px-1.5 ${
        highlight ? 'border-white/40' : 'border-white/20'
      }`}
    >
      {pageIndices.map((idx) => (
        <CleanMiniPage
          key={idx}
          url={resolvePageUrl(previewUrls, idx)}
          alt={`${idx + 1}P`}
          maxWidth={isSingle ? 118 : 58}
          maxHeight={isSingle ? 94 : 90}
        />
      ))}
      <span className="reader-preview-page-badge">{badge}</span>
      {coverLabel && <span className="reader-preview-cover-badge">{coverLabel}</span>}
    </div>
  );
}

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
  const [animState, setAnimState] = useState<{
    primary: PrimaryReadingMode;
    direction: ReadingDirection;
    spreadCoverOffset: boolean;
    kind: PreviewAnimKind;
    key: number;
  }>({ primary, direction, spreadCoverOffset, kind: '', key: 0 });

  if (
    animState.primary !== primary ||
    animState.direction !== direction ||
    animState.spreadCoverOffset !== spreadCoverOffset
  ) {
    let nextKind: PreviewAnimKind = '';
    if (animState.primary !== primary) {
      nextKind = primary === 'vertical' ? 'v' : 's';
    } else if (animState.direction !== direction && primary !== 'vertical') {
      nextKind = direction === 'rtl' ? 'r' : 'l';
    } else if (animState.spreadCoverOffset !== spreadCoverOffset && primary === 'spread') {
      nextKind = 's';
    }
    setAnimState({
      primary,
      direction,
      spreadCoverOffset,
      kind: nextKind,
      key: nextKind ? animState.key + 1 : animState.key,
    });
  }

  const rtl = direction === 'rtl';
  const p1 = resolvePageUrl(previewUrls, 0);
  const p2 = resolvePageUrl(previewUrls, 1);

  const spreadFrames = (() => {
    const first = {
      key: 'f1',
      pageIndices: spreadCoverOffset ? [0] : rtl ? [1, 0] : [0, 1],
      badge: spreadCoverOffset ? '1P' : '1-2P',
      coverLabel: spreadCoverOffset ? t('readerPreview.cover') : undefined,
      highlight: true,
    };
    const second = {
      key: 'f2',
      pageIndices: spreadCoverOffset ? (rtl ? [2, 1] : [1, 2]) : rtl ? [3, 2] : [2, 3],
      badge: spreadCoverOffset ? '2-3P' : '3-4P',
      coverLabel: undefined,
      highlight: false,
    };
    return rtl ? [second, first] : [first, second];
  })();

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

      {primary === 'spread' && (
        <div
          key={`spread-${animState.key}`}
          className={`flex w-full items-center justify-center gap-2.5 px-3 ${animClass(animState.kind)}`}
        >
          {spreadFrames.map((frame) => (
            <SpreadPreviewFrame
              key={frame.key}
              pageIndices={frame.pageIndices}
              badge={frame.badge}
              coverLabel={frame.coverLabel}
              highlight={frame.highlight}
              previewUrls={previewUrls}
            />
          ))}
        </div>
      )}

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
  const animNonce = useChangeNonce(fitMode);

  useEffect(() => {
    const onResize = () => setViewportRatio(getViewportAspectRatio());
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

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

  const fallbackW =
    fitMode === 'height'
      ? Math.round(frameH * 0.65)
      : fitMode === 'width'
        ? frameW
        : Math.min(frameW - 12, Math.round(frameH * 0.65));
  const fallbackH =
    fitMode === 'height'
      ? frameH
      : fitMode === 'width'
        ? Math.round(frameW * 1.4)
        : Math.round(frameH * 0.85);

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
          <PreviewFallbackPage
            width={fallbackW}
            height={fallbackH}
            className="m-auto transition-all duration-300"
          />
        )}
      </div>
    </div>
  );
}
