import type { PageItem } from '@/api/types';
import { PageThumbStripFrame } from '@/components/thumbStrip/PageThumbStripFrame';
import { useI18n } from '@/i18n';

interface QuickThumbStripProps {
  open: boolean;
  archiveId: string;
  pages: PageItem[];
  visiblePages: number[];
  currentPage: number;
  rtl: boolean;
  onSelectPage: (page: number) => void;
  onScrubCommit: (page: number) => void;
  onClose: () => void;
}

export function QuickThumbStrip({
  open,
  archiveId,
  pages,
  visiblePages,
  currentPage,
  rtl,
  onSelectPage,
  onScrubCommit,
  onClose,
}: QuickThumbStripProps) {
  const { t } = useI18n();

  return (
    <PageThumbStripFrame
      open={open}
      archiveId={archiveId}
      pages={pages}
      currentPage={currentPage}
      isPageActive={(idx, previewPage) =>
        previewPage != null ? idx === previewPage : visiblePages.includes(idx)
      }
      rtl={rtl}
      zIndexClass="z-40"
      positionClass="absolute"
      showBackdrop={false}
      onSelectPage={onSelectPage}
      onScrubCommit={onScrubCommit}
      onClose={onClose}
      renderHeader={({ previewPage, totalPages }) => {
        const headerLabel =
          previewPage != null
            ? `${previewPage} / ${totalPages || '?'}`
            : `${visiblePages.length === 2 ? `${visiblePages[0]}–${visiblePages[1]}` : `${currentPage}`} / ${totalPages || '?'}`;
        return (
          <div className="flex items-center gap-2 pt-2">
            <span className="text-[12px] font-extrabold">{t('reader.pageJump')}</span>
            <span className="inline-flex items-center rounded-full bg-[var(--accent)] px-2.5 py-1 text-[12px] font-extrabold leading-none text-white tabular-nums shadow-[0_2px_8px_rgba(234,88,12,0.35)]">
              {headerLabel}
            </span>
          </div>
        );
      }}
    />
  );
}
