import { ArrowLeft, Info, Maximize, Minimize, Star } from 'lucide-react';
import type { Archive } from '@/api/types';
import { useI18n } from '@/i18n';

interface ReaderTopBarProps {
  archive?: Archive;
  hudVisible: boolean;
  hudFadingOut: boolean;
  isBookmarked: boolean;
  isFullscreen: boolean;
  onBack: () => void;
  onOpenDetails: () => void;
  onToggleBookmark: () => void;
  onToggleFullscreen: () => void;
}

export function ReaderTopBar({
  archive,
  hudVisible,
  hudFadingOut,
  isBookmarked,
  isFullscreen,
  onBack,
  onOpenDetails,
  onToggleBookmark,
  onToggleFullscreen,
}: ReaderTopBarProps) {
  const { t } = useI18n();

  return (
    <header
      className={`fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-2 bg-[var(--glass)] px-4 pb-3 pt-safe-3 text-[var(--fg)] backdrop-blur-md ${
        hudFadingOut
          ? 'translate-y-0 opacity-0 pointer-events-none transition-opacity duration-300 ease-out'
          : hudVisible
            ? 'translate-y-0 opacity-100 transition-[opacity,transform] duration-200 ease-out'
            : '-translate-y-full opacity-0 pointer-events-none transition-[opacity,transform] duration-200 ease-out'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="rounded-full p-2 hover:bg-[var(--surface-2)]"
          aria-label={t('common.back')}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-sm font-bold leading-tight">{archive?.title || t('common.loading')}</h1>
          {archive?.filename && (
            <p className="truncate text-[11px] text-[var(--fg-muted)]">{archive.filename}</p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {archive && (
          <button
            type="button"
            onClick={onOpenDetails}
            className="rounded-full bg-[var(--surface-2)] p-2 hover:bg-[var(--surface-3)]"
            title={t('reader.detailsInfo')}
            aria-label={t('reader.detailsInfo')}
          >
            <Info className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleBookmark}
          className="rounded-full bg-[var(--surface-2)] p-2 hover:bg-[var(--surface-3)]"
          title={t('archive.favorite')}
          aria-label={t('archive.favorite')}
        >
          <Star className={`h-4 w-4 ${isBookmarked ? 'fill-amber-400 text-amber-400' : ''}`} />
        </button>
        <button
          type="button"
          onClick={onToggleFullscreen}
          className="hidden rounded-full bg-[var(--surface-2)] p-2 hover:bg-[var(--surface-3)] sm:inline-flex"
          title={t('reader.fullscreenShortcut')}
          aria-label={t('reader.fullscreen')}
        >
          {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
        </button>
      </div>
    </header>
  );
}
