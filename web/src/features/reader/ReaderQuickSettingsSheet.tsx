import { useMemo } from 'react';
import type { PageItem } from '@/api/types';
import { ModalSheet } from '@/components/ModalSheet';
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

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={t('reader.settings')}
      maxWidthClass="max-w-md"
      zIndexClass="z-45"
      bodyClassName="space-y-3 overflow-y-auto px-4 pt-4 pb-safe-5 text-[var(--fg)]"
    >
      <ReaderSettingsPanel previewUrls={previewUrls} />
    </ModalSheet>
  );
}
