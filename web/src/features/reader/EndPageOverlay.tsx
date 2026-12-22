import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import type { EpisodePreview } from './useAdjacentEpisodePreviews';

interface EndPageOverlayProps {
  edge: 'start' | 'end' | null;
  rtl: boolean;
  busy: boolean;
  prevPreview: EpisodePreview;
  nextPreview: EpisodePreview;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onExit: () => void;
  onDismiss: () => void;
}

const THUMB_BOX_CLASS =
  'relative aspect-[3/4] w-full max-w-[112px] overflow-hidden rounded-xl bg-white/10 ring-1 ring-white/15';

/** Cover thumbnail for an episode card; decorative (the button carries the accessible name). */
function EpisodeThumb({ id, pending }: { id?: string; pending?: boolean }) {
  const src = id ? api.thumbnailUrl(id) : undefined;
  const [imgState, setImgState] = useState<{ src: string | undefined; loaded: boolean; failed: boolean }>({
    src,
    loaded: false,
    failed: false,
  });
  const loaded = imgState.src === src && imgState.loaded;
  const failed = imgState.src === src && imgState.failed;

  const imgRefCallback = useCallback(
    (img: HTMLImageElement | null) => {
      if (img && img.complete && img.naturalWidth > 0) {
        setImgState((prev) =>
          prev.src === src && prev.loaded ? prev : { src, loaded: true, failed: false }
        );
      }
    },
    [src]
  );

  if (!id && pending) {
    return (
      <div className={THUMB_BOX_CLASS} aria-hidden="true">
        <div className="absolute inset-0 animate-pulse bg-white/10" />
      </div>
    );
  }

  if (!id || failed) {
    return (
      <div className={`${THUMB_BOX_CLASS} flex items-center justify-center text-white/40`} aria-hidden="true">
        <BookOpen className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className={THUMB_BOX_CLASS}>
      {!loaded && <div className="absolute inset-0 animate-pulse bg-white/10" />}
      <img
        ref={imgRefCallback}
        src={src}
        alt=""
        aria-hidden="true"
        loading="eager"
        fetchPriority="high"
        decoding="async"
        onLoad={() => setImgState({ src, loaded: true, failed: false })}
        onError={() => setImgState({ src, loaded: false, failed: true })}
        className={`h-full w-full object-cover transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </div>
  );
}

interface EpisodeCardButtonProps {
  preview: EpisodePreview;
  label: string;
  busy: boolean;
  onClick: () => void;
}

function EpisodeCardButton({ preview, label, busy, onClick }: EpisodeCardButtonProps) {
  const ariaLabel = preview.title ? `${label} - ${preview.title}` : label;

  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      aria-label={ariaLabel}
      className="flex min-w-0 flex-1 flex-col items-center gap-2 rounded-2xl px-2 py-2.5 text-white/90 transition hover:bg-white/10 hover:text-white active:scale-95 disabled:opacity-50 max-w-[136px]"
    >
      <EpisodeThumb key={preview.id ?? 'none'} id={preview.id} pending={preview.pending} />
      <span className="text-base font-semibold">{label}</span>
      <span className="flex h-4 w-full items-center justify-center">
        {preview.titleLoading ? (
          <span className="h-2.5 w-3/4 animate-pulse rounded-full bg-white/15" aria-hidden="true" />
        ) : preview.title ? (
          <span className="w-full truncate text-center text-[11px] leading-4 text-white/55">
            {preview.title}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function EndPageOverlay({
  edge,
  rtl,
  busy,
  prevPreview,
  nextPreview,
  onPrevEpisode,
  onNextEpisode,
  onExit,
  onDismiss,
}: EndPageOverlayProps) {
  const { t } = useI18n();
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!edge) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [edge, onDismiss]);

  if (!edge) return null;

  const tipText =
    edge === 'start' ? t('reader.endOverlayStartTip') : t('reader.endOverlayEndTip');

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && e.target.closest('button')) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleBackdropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start || (e.target instanceof Element && e.target.closest('button'))) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    // Swiping further in the boundary direction triggers prev/next episode
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      const movingNext = rtl ? dx > 0 : dx < 0;
      if (edge === 'end' && movingNext) {
        onNextEpisode();
        return;
      }
      if (edge === 'start' && !movingNext) {
        onPrevEpisode();
        return;
      }
      onDismiss();
      return;
    }

    // Tapping on the boundary edge zone repeats navigation; tapping center dismisses
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    if (relX < 0.28) {
      const tapNext = rtl;
      if (edge === 'end' && tapNext) onNextEpisode();
      else if (edge === 'start' && !tapNext) onPrevEpisode();
      else onDismiss();
      return;
    }
    if (relX > 0.72) {
      const tapNext = !rtl;
      if (edge === 'end' && tapNext) onNextEpisode();
      else if (edge === 'start' && !tapNext) onPrevEpisode();
      else onDismiss();
      return;
    }

    onDismiss();
  };

  // Card mode when a neighbour is known or being resolved; otherwise keep
  // the compact text buttons exactly as before.
  const useCards = Boolean(prevPreview.id || nextPreview.id || prevPreview.pending || nextPreview.pending);

  const renderEpisodeControl = (kind: 'prev' | 'next') => {
    const isPrev = kind === 'prev';
    const preview = isPrev ? prevPreview : nextPreview;
    const label = isPrev ? t('reader.prevEpisode') : t('reader.nextEpisode');
    const handler = isPrev ? onPrevEpisode : onNextEpisode;
    if (useCards) {
      return (
        <EpisodeCardButton
          key={kind}
          preview={preview}
          label={label}
          busy={busy}
          onClick={handler}
        />
      );
    }
    return (
      <button
        key={kind}
        type="button"
        disabled={busy}
        onClick={handler}
        className="rounded-2xl px-4 py-2.5 text-base font-semibold text-white/90 transition hover:bg-white/10 hover:text-white active:scale-95 disabled:opacity-50 sm:text-lg"
      >
        {label}
      </button>
    );
  };

  // Match reading direction: in RTL, Next sits on the left and Prev on the right.
  const leftKind = rtl ? 'next' : 'prev';
  const rightKind = rtl ? 'prev' : 'next';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={edge === 'start' ? t('reader.endOverlayStartAria') : t('reader.endOverlayEndAria')}
      onPointerDown={handleBackdropPointerDown}
      onPointerUp={handleBackdropPointerUp}
      className="absolute inset-0 z-35 flex flex-col overflow-y-auto bg-black/80 px-6 text-white backdrop-blur-xs select-none"
    >
      <div className="m-auto flex w-full flex-col items-center py-6">
        <p className="mb-10 max-w-md text-center text-sm leading-relaxed text-white/90 sm:text-base">
          {tipText}
        </p>

        <div
          className={
            useCards
              ? 'flex w-full max-w-xl items-center justify-center gap-3 sm:gap-8'
              : 'flex items-center justify-center gap-8 sm:gap-14'
          }
        >
          {renderEpisodeControl(leftKind)}

          <button
            type="button"
            onClick={onExit}
            className="rounded-2xl px-6 py-3 text-3xl font-bold tracking-wider text-white transition hover:bg-white/10 active:scale-95 sm:text-4xl"
          >
            {t('reader.endOverlayExit')}
          </button>

          {renderEpisodeControl(rightKind)}
        </div>

        <p className="mt-10 text-xs text-white/50">{t('reader.endOverlayDismissHint')}</p>
      </div>
    </div>
  );
}
