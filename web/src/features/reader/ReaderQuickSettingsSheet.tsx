import { useMemo } from 'react';
import { X } from 'lucide-react';
import type { PageItem } from '@/api/types';
import { useI18n } from '@/i18n';
import { ReaderSettingsPanel } from './ReaderSettingsPanel';
import { MAX_PREVIEW_PAGES } from './ReaderSettingsPreviews';

interface ReaderQuickSettingsSheetProps {
  open: boolean;
  pages: readonly PageItem[];
  onClose: () => void;
}

export function ReaderQuickSettingsSheet({ open, pages, onClose }: ReaderQuickSettingsSheetProps) {
  const { t } = useI18n();
  const previewUrls = useMemo(() => pages.slice(0, MAX_PREVIEW_PAGES).map((p) => p.url), [pages]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-45 flex items-end justify-center sm:items-center sm:p-4">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />
      <div className="relative z-10 max-h-[85dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-3xl bg-[var(--bg)] px-4 pt-5 pb-safe-5 text-[var(--fg)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold">{t('reader.settings')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
            aria-label={t('common.close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <ReaderSettingsPanel previewUrls={previewUrls} />
      </div>
    </div>
  );
}
