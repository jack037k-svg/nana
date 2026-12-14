import type { CSSProperties } from 'react';
import { Play, Settings, SkipBack, SkipForward, Square } from 'lucide-react';
import { useI18n } from '@/i18n';

interface ReaderBottomBarProps {
  hudVisible: boolean;
  hudFadingOut: boolean;
  showThumbs: boolean;
  showQuickSettings: boolean;
  currentPage: number;
  totalPages: number;
  currentLabel: string;
  rtl: boolean;
  switchingEpisode: boolean;
  autoScrollActive: boolean;
  autoScrollProgress: number;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onJumpToPage: (page: number) => void;
  onPrevEpisode: () => void;
  onNextEpisode: () => void;
  onToggleQuickSettings: () => void;
  onOpenThumbs: () => void;
  onToggleAutoScroll: () => void;
}

export function ReaderBottomBar({
  hudVisible,
  hudFadingOut,
  showThumbs,
  showQuickSettings,
  currentPage,
  totalPages,
  currentLabel,
  rtl,
  switchingEpisode,
  autoScrollActive,
  autoScrollProgress,
  onScrubStart,
  onScrubEnd,
  onJumpToPage,
  onPrevEpisode,
  onNextEpisode,
  onToggleQuickSettings,
  onOpenThumbs,
  onToggleAutoScroll,
}: ReaderBottomBarProps) {
  const { t } = useI18n();
  const scrubFillPct = totalPages > 1 ? ((currentPage - 1) / (totalPages - 1)) * 100 : 0;
  const autoScrollDeg = Math.round((autoScrollProgress * 360) % 360);

  return (
    <footer
      className={`fixed inset-x-0 bottom-0 z-30 mx-auto max-w-2xl rounded-t-3xl border border-b-0 border-[var(--border)] bg-[var(--glass)] px-3.5 pt-1.5 pb-[calc(0.625rem_+_env(safe-area-inset-bottom,0px))] text-[var(--fg)] shadow-[0_-8px_30px_rgba(0,0,0,0.25)] backdrop-blur-md ${
        hudFadingOut
          ? 'translate-y-0 opacity-0 pointer-events-none transition-opacity duration-300 ease-out'
          : hudVisible && !showThumbs
            ? 'translate-y-0 opacity-100 transition-[opacity,transform] duration-200 ease-out'
            : 'translate-y-full opacity-0 pointer-events-none transition-[opacity,transform] duration-200 ease-out'
      }`}
    >
      {totalPages > 1 && (
        <div className="flex items-center">
          <input
            type="range"
            min={1}
            max={totalPages}
            value={currentPage}
            style={{ '--fill': `${scrubFillPct}%` } as CSSProperties}
            dir={rtl ? 'rtl' : 'ltr'}
            onPointerDown={onScrubStart}
            onPointerUp={onScrubEnd}
            onPointerCancel={onScrubEnd}
            onBlur={onScrubEnd}
            onChange={(e) => onJumpToPage(Number(e.target.value))}
            className="reader-scrub reader-scrub-sm w-full"
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={switchingEpisode}
            onClick={onPrevEpisode}
            className="inline-flex items-center gap-1 rounded-full px-[9px] py-[7px] text-xs font-semibold transition hover:bg-[var(--surface-2)] disabled:opacity-50"
            title={t('reader.prevEpisodeLabel')}
            aria-label={t('reader.prevEpisodeLabel')}
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleQuickSettings}
            className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
              showQuickSettings
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--fg-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]'
            }`}
            title={t('reader.settings')}
            aria-label={t('reader.settings')}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenThumbs}
          className="rounded-full px-[10px] py-[6px] text-sm font-bold tabular-nums text-[var(--fg)] transition hover:bg-[var(--surface-2)] active:scale-95"
          title={t('reader.openThumbStrip')}
        >
          {currentLabel}{' '}
          <span className="font-semibold text-[var(--fg-muted)]">/ {totalPages || '?'}</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleAutoScroll}
            style={
              autoScrollActive
                ? {
                    background: `conic-gradient(var(--accent) ${autoScrollDeg}deg, var(--surface-3) ${autoScrollDeg}deg)`,
                  }
                : undefined
            }
            className={`relative flex h-8 w-8 items-center justify-center rounded-full p-0.5 transition ${
              autoScrollActive ? '' : 'hover:bg-[var(--surface-2)]'
            }`}
            title={autoScrollActive ? t('reader.stopAutoScroll') : t('reader.startAutoScroll')}
            aria-label={autoScrollActive ? t('reader.stopAutoScroll') : t('reader.startAutoScroll')}
          >
            <span
              className={`flex h-full w-full items-center justify-center rounded-full ${
                autoScrollActive ? 'bg-[var(--surface)] text-[var(--accent)]' : ''
              }`}
            >
              {autoScrollActive ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
            </span>
          </button>

          <button
            type="button"
            disabled={switchingEpisode}
            onClick={onNextEpisode}
            className="inline-flex items-center gap-1 rounded-full px-[9px] py-[7px] text-xs font-semibold transition hover:bg-[var(--surface-2)] disabled:opacity-50"
            title={t('reader.nextEpisodeLabel')}
            aria-label={t('reader.nextEpisodeLabel')}
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>
      </div>
    </footer>
  );
}
