import { useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive, TankoubonFull } from '@/api/types';
import { AppShell } from '@/components/AppShell';
import { ArchiveCard } from '@/components/ArchiveCard';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useOverlays } from '@/stores/overlays';
import { setReadingQueueFromArchives } from '@/stores/readingQueue';

export function TankoubonDetailView({ tankId }: { tankId: string }) {
  const navigate = useNavigate();
  const { openDetails } = useOverlays();
  const { t, formatNumber, formatCount } = useI18n();
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const {
    data: fullPages,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useInfiniteQuery<
    TankoubonFull,
    Error,
    { pages: TankoubonFull[]; pageParams: number[] },
    readonly unknown[],
    number
  >({
    queryKey: queryKeys.tankoubonFull(tankId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.getTankoubonFull(tankId, pageParam),
    getNextPageParam: (lastPage, allPages) => {
      if (lastPage.archives.length === 0) return undefined;
      const loaded = allPages.reduce((sum, p) => sum + p.archives.length, 0);
      const total = lastPage.total || lastPage.filtered;
      if (total === 0 || loaded >= total) return undefined;
      return allPages.length;
    },
  });

  useInfiniteScroll(loadMoreRef, {
    enabled: Boolean(hasNextPage) && !isFetchingNextPage && !isLoading,
    onLoadMore: () => void fetchNextPage(),
  });

  const firstPage = fullPages?.pages[0];
  const archives = useMemo(() => {
    const seen = new Set<string>();
    const merged: Archive[] = [];
    for (const p of fullPages?.pages ?? []) {
      for (const arc of p.archives) {
        if (seen.has(arc.id)) continue;
        seen.add(arc.id);
        merged.push(arc);
      }
    }
    return merged;
  }, [fullPages]);

  const totalInTank = firstPage?.total || archives.length;

  return (
    <AppShell
      title={firstPage?.name || t('tankoubons.detailFallbackTitle')}
      onTitleClick={() => navigate('/tankoubons')}
      headerRight={
        <button
          type="button"
          onClick={() => navigate('/tankoubons')}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-semibold"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> {t('tankoubons.backToList')}
        </button>
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--fg-muted)]">
          <LoaderCircle className="h-5 w-5 animate-spin text-[var(--accent)]" />
          <span>{t('common.loading')}</span>
        </div>
      ) : firstPage && firstPage.id ? (
        <div>
          {firstPage.summary && (
            <p className="mb-4 rounded-2xl bg-[var(--surface)] p-3.5 text-sm text-[var(--fg-muted)]">
              {firstPage.summary}
            </p>
          )}
          {archives.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-[var(--border)] py-16 text-center text-sm text-[var(--fg-muted)]">
              {t('tankoubons.emptyDetail')}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3 lg:grid-cols-5">
                {archives.map((arc) => (
                  <ArchiveCard
                    key={arc.id}
                    archive={arc}
                    viewMode="grid"
                    onOpen={(a) => {
                      setReadingQueueFromArchives(archives, a.id);
                      navigate(`/read/${encodeURIComponent(a.id)}`);
                    }}
                    onDetails={openDetails}
                  />
                ))}
              </div>

              <div ref={loadMoreRef} className="mt-6 flex justify-center py-2">
                {isFetchingNextPage ? (
                  <div className="inline-flex items-center gap-2 text-xs text-[var(--fg-muted)]">
                    <LoaderCircle className="h-4 w-4 animate-spin text-[var(--accent)]" />
                    <span>{t('common.loadingMore')}</span>
                  </div>
                ) : hasNextPage ? (
                  <button
                    type="button"
                    onClick={() => void fetchNextPage()}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2 text-xs font-semibold text-[var(--fg)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    {t('tankoubons.loadMoreVolumes', {
                      shown: formatNumber(archives.length),
                      total: formatCount('volume', totalInTank),
                    })}
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : (
        <p className="py-12 text-center text-sm text-[var(--fg-muted)]">{t('tankoubons.notFound')}</p>
      )}
    </AppShell>
  );
}
