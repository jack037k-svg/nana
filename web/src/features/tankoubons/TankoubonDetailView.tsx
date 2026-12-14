import { useMemo, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AppShell } from '@/components/AppShell';
import { ArchiveCard } from '@/components/ArchiveCard';
import { LoadMoreFooter } from '@/components/LoadMoreFooter';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useOpenArchive } from '@/hooks/useOpenArchive';
import { useI18n } from '@/i18n';
import { flattenUniqueById } from '@/lib/pagination';
import { queryKeys } from '@/queries/keys';
import { useOverlays } from '@/stores/overlays';

export function TankoubonDetailView() {
  const { tankId = '' } = useParams();
  const navigate = useNavigate();
  const openArchive = useOpenArchive();
  const { openDetails } = useOverlays();
  const { t, formatNumber, formatCount } = useI18n();
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const {
    data: fullPages,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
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
    enabled: Boolean(tankId),
  });

  useInfiniteScroll(loadMoreRef, {
    enabled: Boolean(hasNextPage) && !isFetchingNextPage && !isLoading,
    onLoadMore: () => void fetchNextPage(),
  });

  const firstPage = fullPages?.pages[0];
  const archives = useMemo(
    () => flattenUniqueById(fullPages?.pages, (p) => p.archives),
    [fullPages]
  );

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
                    onOpen={(a) => openArchive(a, archives)}
                    onDetails={openDetails}
                  />
                ))}
              </div>

              <LoadMoreFooter
                sentinelRef={loadMoreRef}
                isFetchingNextPage={isFetchingNextPage}
                hasNextPage={Boolean(hasNextPage)}
                onLoadMore={() => void fetchNextPage()}
                buttonLabel={t('tankoubons.loadMoreVolumes', {
                  shown: formatNumber(archives.length),
                  total: formatCount('volume', totalInTank),
                })}
              />
            </>
          )}
        </div>
      ) : (
        <p className="py-12 text-center text-sm text-[var(--fg-muted)]">{t('tankoubons.notFound')}</p>
      )}
    </AppShell>
  );
}
