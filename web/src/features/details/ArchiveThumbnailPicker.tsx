import { useState } from 'react';
import { useI18n } from '@/i18n';
import { useUpdateThumbnailPageMutation } from '@/queries/mutations';

interface ArchiveThumbnailPickerProps {
  archiveId: string;
  pageCount: number;
  onUpdated: () => void;
}

export function ArchiveThumbnailPicker({ archiveId, pageCount, onUpdated }: ArchiveThumbnailPickerProps) {
  const { t } = useI18n();
  const updateThumb = useUpdateThumbnailPageMutation();
  const [thumbPage, setThumbPage] = useState('');

  const handleUpdateThumbnail = () => {
    const page = Number(thumbPage);
    if (!Number.isInteger(page) || page < 1 || updateThumb.isPending) return;
    updateThumb.mutate({ archiveId, page }, { onSuccess: onUpdated });
  };

  return (
    <div className="flex items-center gap-2 rounded-2xl bg-[var(--surface)] p-3.5">
      <input
        type="number"
        min={1}
        max={pageCount || undefined}
        value={thumbPage}
        onChange={(e) => setThumbPage(e.target.value)}
        placeholder={t('thumbPicker.placeholder', { max: pageCount || '?' })}
        className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base sm:text-sm"
      />
      <button
        type="button"
        disabled={updateThumb.isPending}
        onClick={handleUpdateThumbnail}
        className="rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
      >
        {t('common.change')}
      </button>
    </div>
  );
}
