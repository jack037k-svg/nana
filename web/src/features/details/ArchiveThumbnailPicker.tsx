import { useState } from 'react';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import { useJobs } from '@/stores/jobs';

interface ArchiveThumbnailPickerProps {
  archiveId: string;
  pageCount: number;
  onUpdated: () => Promise<void>;
}

export function ArchiveThumbnailPicker({ archiveId, pageCount, onUpdated }: ArchiveThumbnailPickerProps) {
  const { notify } = useJobs();
  const { t, translateError } = useI18n();
  const [thumbPage, setThumbPage] = useState('');

  const handleUpdateThumbnail = async () => {
    const p = Number(thumbPage);
    if (!Number.isInteger(p) || p < 1) return;
    try {
      await api.updateThumbnailPage(archiveId, p);
      await onUpdated();
      notify(t('thumbPicker.updated', { page: p }), 'success');
    } catch (err) {
      notify(translateError(err, 'thumbPicker.updateFailed'), 'error');
    }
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
        onClick={() => void handleUpdateThumbnail()}
        className="rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white"
      >
        {t('common.change')}
      </button>
    </div>
  );
}
