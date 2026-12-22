import { useEffect, useState } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { PageThumbStripFrame } from '@/components/thumbStrip/PageThumbStripFrame';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useUpdateThumbnailPageMutation } from '@/queries/mutations';

interface ArchiveThumbnailPickerProps {
  open: boolean;
  archiveId: string;
  initialPage: number;
  onPreviewPageChange: (page: number | null) => void;
  onUpdated: (page: number) => void;
  onClose: () => void;
}

export function ArchiveThumbnailPicker({
  open,
  archiveId,
  initialPage,
  onPreviewPageChange,
  onUpdated,
  onClose,
}: ArchiveThumbnailPickerProps) {
  if (!open) return null;
  return (
    <ArchiveThumbnailPickerInner
      key={`${archiveId}:${initialPage}`}
      archiveId={archiveId}
      initialPage={initialPage}
      onPreviewPageChange={onPreviewPageChange}
      onUpdated={onUpdated}
      onClose={onClose}
    />
  );
}

function ArchiveThumbnailPickerInner({
  archiveId,
  initialPage,
  onPreviewPageChange,
  onUpdated,
  onClose,
}: Omit<ArchiveThumbnailPickerProps, 'open'>) {
  const { t } = useI18n();
  const updateThumb = useUpdateThumbnailPageMutation();
  const [rawSelectedPage, setSelectedPage] = useState(() => Math.max(1, initialPage));

  const {
    data: files,
    isLoading,
    error,
  } = useQuery({
    queryKey: queryKeys.archiveFiles(archiveId),
    queryFn: () => api.getArchiveFiles(archiveId),
    enabled: Boolean(archiveId),
    staleTime: 10 * 60_000,
  });

  const pages = files?.pages ?? [];
  const totalPages = pages.length;
  const selectedPage =
    totalPages > 0 ? Math.min(Math.max(1, rawSelectedPage), totalPages) : Math.max(1, rawSelectedPage);

  useEffect(() => {
    onPreviewPageChange(selectedPage);
    return () => {
      onPreviewPageChange(null);
    };
  }, [selectedPage, onPreviewPageChange]);

  const handleConfirm = () => {
    if (totalPages <= 0 || updateThumb.isPending) return;
    const targetPage = Math.min(Math.max(1, selectedPage), totalPages);
    updateThumb.mutate({ archiveId, page: targetPage }, { onSuccess: () => onUpdated(targetPage) });
  };

  const emptyState = isLoading ? (
    <span className="inline-flex items-center gap-2">
      <LoaderCircle className="h-4 w-4 animate-spin text-[var(--accent)]" />
      {t('common.loading')}
    </span>
  ) : error ? (
    <span className="text-rose-500">{t('thumbPicker.loadFailed')}</span>
  ) : (
    <span>—</span>
  );

  return (
    <PageThumbStripFrame
      open
      archiveId={archiveId}
      pages={pages}
      currentPage={selectedPage}
      isPageActive={(idx, previewPage) => idx === (previewPage ?? selectedPage)}
      rtl={false}
      zIndexClass="z-[60]"
      showBackdrop
      onSelectPage={(page) => setSelectedPage(page)}
      onScrubCommit={(page) => setSelectedPage(page)}
      onClose={onClose}
      emptyState={emptyState}
      renderHeader={({ displayedPage, totalPages: total }) => (
        <>
          <div className="flex min-w-0 items-center gap-2 pt-2">
            <span className="truncate text-[12px] font-extrabold">{t('detail.changeCover')}</span>
            <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--accent)] px-2.5 py-1 text-[12px] font-extrabold leading-none text-white tabular-nums shadow-[0_2px_8px_rgba(234,88,12,0.35)]">
              {displayedPage} / {total || '?'}
            </span>
          </div>
          <div
            className="flex shrink-0 items-center gap-1.5 pt-2"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={isLoading || total === 0 || updateThumb.isPending}
              onClick={handleConfirm}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-xs font-bold text-white shadow-xs transition hover:brightness-110 active:scale-95 disabled:opacity-50"
            >
              {updateThumb.isPending && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
              {t('thumbPicker.setCover')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-2)]/80 text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </>
      )}
    />
  );
}
