import { ArrowLeft, Info, Maximize, Minimize, Settings, Star, User } from 'lucide-react';
import type { Archive } from '@/api/types';
import { useI18n } from '@/i18n';
import { ReaderHudBackdrop } from './ReaderHudBackdrop';

interface ReaderTopBarProps {
  archive?: Archive;
  hudVisible: boolean;
  hudFadingOut: boolean;
  isBookmarked: boolean;
  isFullscreen: boolean;
  showQuickSettings: boolean;
  onBack: () => void;
  onOpenDetails: () => void;
  onToggleBookmark: () => void;
  onToggleQuickSettings: () => void;
  onToggleFullscreen: () => void;
  onSearchArtist: (artistName: string) => void;
}

export function ReaderTopBar({
  archive,
  hudVisible,
  hudFadingOut,
  isBookmarked,
  isFullscreen,
  showQuickSettings,
  onBack,
  onOpenDetails,
  onToggleBookmark,
  onToggleQuickSettings,
  onToggleFullscreen,
  onSearchArtist,
}: ReaderTopBarProps) {
  const { t } = useI18n();
  const artistTag = archive?.tags.find((tag) => (tag.namespace ?? '').trim().toLowerCase() === 'artist');

  return (
    <header className="reader-top-bar pointer-events-none absolute inset-x-0 top-0 z-30 px-3 pt-safe-3">
      <ReaderHudBackdrop edge="top" visible={hudVisible} fadingOut={hudFadingOut} />
      <div
        className={`relative z-10 flex items-center justify-between gap-2 ${
          hudFadingOut
            ? 'translate-y-0 opacity-0 pointer-events-none transition-opacity duration-300 ease-out'
            : hudVisible
              ? 'translate-y-0 opacity-100 pointer-events-auto transition-[opacity,transform] duration-200 ease-out'
              : '-translate-y-full opacity-0 pointer-events-none transition-[opacity,transform] duration-200 ease-out'
        }`}
      >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onBack}
          className="reader-float-btn flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full transition hover:brightness-110 active:scale-90"
          aria-label={t('common.back')}
        >
          <ArrowLeft className="h-[19px] w-[19px]" />
        </button>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="truncate text-[13px] font-bold leading-none [text-shadow:0_1px_6px_rgba(0,0,0,0.65)]">
            {archive?.title || t('common.loading')}
          </h1>
          {artistTag && (
            <div className="flex min-w-0 items-center">
              <button
                type="button"
                onClick={() => onSearchArtist(artistTag.text)}
                className="tag-ns-artist tag-chip inline-flex max-w-full items-center gap-1 rounded-full px-2 py-[3px] text-[11px] font-semibold leading-none text-[var(--tag-accent)] transition hover:brightness-110"
                title={t('reader.searchByArtist', { name: artistTag.text })}
                aria-label={t('reader.searchByArtist', { name: artistTag.text })}
              >
                <User className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{artistTag.text}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {archive && (
          <button
            type="button"
            onClick={onOpenDetails}
            className="reader-float-btn flex h-[36px] w-[36px] items-center justify-center rounded-full transition hover:brightness-110 active:scale-90"
            title={t('reader.detailsInfo')}
            aria-label={t('reader.detailsInfo')}
          >
            <Info className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleBookmark}
          className="reader-float-btn flex h-[36px] w-[36px] items-center justify-center rounded-full transition hover:brightness-110 active:scale-90"
          title={t('archive.favorite')}
          aria-label={t('archive.favorite')}
        >
          <Star className={`h-4 w-4 ${isBookmarked ? 'fill-amber-400 text-amber-400' : ''}`} />
        </button>
        <button
          type="button"
          onClick={onToggleQuickSettings}
          aria-expanded={showQuickSettings}
          className="reader-float-btn flex h-[36px] w-[36px] items-center justify-center rounded-full transition hover:brightness-110 active:scale-90"
          title={t('reader.settings')}
          aria-label={t('reader.settings')}
        >
          <Settings className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onToggleFullscreen}
          className="reader-float-btn hidden h-[36px] w-[36px] items-center justify-center rounded-full transition hover:brightness-110 active:scale-90 sm:inline-flex"
          title={t('reader.fullscreenShortcut')}
          aria-label={t('reader.fullscreen')}
        >
          {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
        </button>
      </div>
      </div>
    </header>
  );
}
