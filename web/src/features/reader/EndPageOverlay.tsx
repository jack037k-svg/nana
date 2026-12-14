import { useEffect, useRef } from 'react';
import { useI18n } from '@/i18n';

interface EndPageOverlayProps {
  edge: 'start' | 'end' | null;
  rtl: boolean;
  busy: boolean;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onExit: () => void;
  onDismiss: () => void;
}

export function EndPageOverlay({
  edge,
  rtl,
  busy,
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={edge === 'start' ? t('reader.endOverlayStartAria') : t('reader.endOverlayEndAria')}
      onPointerDown={handleBackdropPointerDown}
      onPointerUp={handleBackdropPointerUp}
      className="fixed inset-0 z-35 flex flex-col items-center justify-center bg-black/80 px-6 text-white backdrop-blur-xs select-none"
    >
      <p className="mb-10 max-w-md text-center text-sm leading-relaxed text-white/90 sm:text-base">
        {tipText}
      </p>

      <div className="flex items-center justify-center gap-8 sm:gap-14">
        <button
          type="button"
          disabled={busy}
          onClick={onPrevEpisode}
          className="rounded-2xl px-4 py-2.5 text-base font-semibold text-white/90 transition hover:bg-white/10 hover:text-white active:scale-95 disabled:opacity-50 sm:text-lg"
        >
          {t('reader.prevEpisode')}
        </button>

        <button
          type="button"
          onClick={onExit}
          className="rounded-2xl px-6 py-3 text-3xl font-bold tracking-wider text-white transition hover:bg-white/10 active:scale-95 sm:text-4xl"
        >
          {t('reader.endOverlayExit')}
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onNextEpisode}
          className="rounded-2xl px-4 py-2.5 text-base font-semibold text-white/90 transition hover:bg-white/10 hover:text-white active:scale-95 disabled:opacity-50 sm:text-lg"
        >
          {t('reader.nextEpisode')}
        </button>
      </div>

      <p className="mt-10 text-xs text-white/50">{t('reader.endOverlayDismissHint')}</p>
    </div>
  );
}
