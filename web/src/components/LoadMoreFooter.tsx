import React from 'react';
import { LoaderCircle } from 'lucide-react';
import { useI18n } from '@/i18n';

interface LoadMoreFooterProps {
  sentinelRef?: React.RefObject<HTMLDivElement | null>;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  onLoadMore: () => void;
  buttonLabel: string;
  className?: string;
}

export function LoadMoreFooter({
  sentinelRef,
  isFetchingNextPage,
  hasNextPage,
  onLoadMore,
  buttonLabel,
  className = 'mt-6 flex justify-center py-2',
}: LoadMoreFooterProps) {
  const { t } = useI18n();

  return (
    <div ref={sentinelRef} className={className}>
      {isFetchingNextPage ? (
        <div className="inline-flex items-center gap-2 text-xs text-[var(--fg-muted)]">
          <LoaderCircle className="h-4 w-4 animate-spin text-[var(--accent)]" />
          <span>{t('common.loadingMore')}</span>
        </div>
      ) : hasNextPage ? (
        <button
          type="button"
          onClick={onLoadMore}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2 text-xs font-semibold text-[var(--fg)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          {buttonLabel}
        </button>
      ) : null}
    </div>
  );
}
