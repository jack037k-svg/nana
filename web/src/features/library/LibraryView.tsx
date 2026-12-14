import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { LoaderCircle, Star } from 'lucide-react';
import type { Archive } from '@/api/types';
import { AppShell } from '@/components/AppShell';
import { useI18n } from '@/i18n';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useBookmarkToggle, useContinueReading } from '@/queries/library';
import { useOverlays } from '@/stores/overlays';
import { setReadingQueueFromArchives } from '@/stores/readingQueue';
import { useSettings } from '@/stores/settings';
import { HomeShelves } from './HomeShelves';
import { LibrarySortHeader } from './LibrarySortHeader';
import { SearchToolbar } from './SearchToolbar';
import { useLibrarySearch } from './useLibrarySearch';
import { VirtualArchiveGrid } from './VirtualArchiveGrid';

interface LibraryViewProps {
  mode: 'all' | 'history' | 'favorites';
}

export function LibraryView({ mode }: LibraryViewProps) {
  const settings = useSettings();
  const { t, formatNumber, formatCount, translateError } = useI18n();
  const navigate = useNavigate();
  const { openDetails } = useOverlays();
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const { bookmarkCategoryId, bookmarkedIds, toggleBookmark } = useBookmarkToggle();

  const {
    categoryNameParam,
    effectiveCategory,
    filterState,
    isRandomSort,
    firstPage,
    archives,
    hasActiveSearchOrFilter,
    knownFilteredTotal,
    isLoading,
    isFetching,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    rerollRandom,
    handleFilterChange,
    handleResetView,
    buildContinuation,
  } = useLibrarySearch(mode, bookmarkCategoryId);

  useInfiniteScroll(loadMoreRef, {
    enabled: Boolean(hasNextPage) && !isFetchingNextPage && !isLoading,
    onLoadMore: () => void fetchNextPage(),
    rootMargin: '450px 0px',
  });

  const hasAnyHomeShelfEnabled =
    settings.showHomeContinue ||
    settings.showHomeRandom ||
    settings.showHomeNew ||
    settings.showHomeArtists;

  const showHomeShelves =
    mode === 'all' &&
    settings.showRandomCarousel &&
    hasAnyHomeShelfEnabled &&
    !effectiveCategory &&
    !hasActiveSearchOrFilter;

  const { data: recentRes } = useContinueReading(showHomeShelves && settings.showHomeContinue);

  const handleOpen = (arc: Archive, sourceList?: Archive[]) => {
    if (arc.isTankoubon) {
      navigate(`/tankoubons/${encodeURIComponent(arc.id)}`);
      return;
    }
    const continuation = sourceList ? undefined : buildContinuation();
    setReadingQueueFromArchives(sourceList ?? archives, arc.id, continuation);
    navigate(`/read/${encodeURIComponent(arc.id)}`);
  };

  const pageTitle =
    mode === 'history'
      ? t('nav.history')
      : mode === 'favorites'
        ? t('nav.favorites')
        : categoryNameParam
          ? categoryNameParam
          : t('nav.home');

  const listHeading = hasActiveSearchOrFilter
    ? t('library.searchResults')
    : mode === 'favorites'
      ? t('nav.favorites')
      : mode === 'history'
        ? t('nav.history')
        : effectiveCategory
          ? t('library.collectionItems')
          : t('library.allBooks');

  const listCountLabel =
    knownFilteredTotal !== undefined
      ? formatCount('book', knownFilteredTotal)
      : firstPage
        ? hasNextPage
          ? formatCount('bookPlus', archives.length)
          : formatCount('book', archives.length)
        : undefined;

  const toolbarTotalCount =
    knownFilteredTotal !== undefined
      ? knownFilteredTotal
      : !hasNextPage && firstPage
        ? archives.length
        : undefined;

  return (
    <AppShell
      title={pageTitle}
      onTitleClick={handleResetView}
      headerRight={
        <button
          type="button"
          onClick={() => navigate(mode === 'favorites' ? '/' : '/favorites')}
          className="rounded-full p-2 text-[var(--fg-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
          title={t('nav.favorites')}
          aria-label={t('nav.favorites')}
        >
          <Star className={`h-5 w-5 ${mode === 'favorites' ? 'fill-amber-400 text-amber-400' : ''}`} />
        </button>
      }
    >
      {mode === 'favorites' && !bookmarkCategoryId ? (
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <p className="text-sm font-medium">{t('library.favoritesNotConfigured')}</p>
          <p className="mt-1 text-xs text-[var(--fg-muted)]">
            {t('library.favoritesNotConfiguredHint')}
          </p>
          <button
            type="button"
            onClick={() => navigate('/categories')}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-white"
          >
            {t('library.goToCollections')}
          </button>
        </div>
      ) : (
        <>
          <SearchToolbar
            state={filterState}
            onChange={handleFilterChange}
            totalCount={toolbarTotalCount}
          />

          {showHomeShelves && (
            <HomeShelves
              recentArchives={recentRes?.data}
              onOpen={handleOpen}
              onDetails={openDetails}
            />
          )}

          <LibrarySortHeader
            heading={listHeading}
            countLabel={listCountLabel}
            filterState={filterState}
            isRandomSort={isRandomSort}
            isRefetching={isFetching && !isFetchingNextPage}
            onChangeFilter={handleFilterChange}
            onRerollRandom={rerollRandom}
          />

          {error && (
            <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-600 dark:text-rose-400">
              {t('library.loadError', { message: translateError(error, 'common.unknownError') })}
            </div>
          )}

          {isLoading || firstPage?.initializing ? (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-sm text-[var(--fg-muted)]">
              <LoaderCircle className="h-7 w-7 animate-spin text-[var(--accent)]" />
              <span>
                {firstPage?.initializing ? t('library.preparingIndex') : t('library.loadingLibrary')}
              </span>
            </div>
          ) : (
            <>
              <VirtualArchiveGrid
                archives={archives}
                bookmarkedIds={bookmarkedIds}
                onOpen={handleOpen}
                onDetails={openDetails}
                onToggleBookmark={(arc) => void toggleBookmark(arc.id)}
              />

              {archives.length > 0 && (
                <div ref={loadMoreRef} className="mt-6 flex flex-col items-center justify-center gap-2.5 py-3">
                  {isFetchingNextPage ? (
                    <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--fg-muted)]">
                      <LoaderCircle className="h-4 w-4 animate-spin text-[var(--accent)]" />
                      <span>{t('common.loadingMore')}</span>
                    </div>
                  ) : hasNextPage ? (
                    <button
                      type="button"
                      onClick={() => void fetchNextPage()}
                      className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2 text-xs font-semibold text-[var(--fg)] shadow-xs transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {knownFilteredTotal !== undefined
                        ? t('library.loadMoreFraction', {
                            shown: formatNumber(archives.length),
                            total: formatCount('book', knownFilteredTotal),
                          })
                        : t('library.loadMoreShowing', { shown: formatCount('book', archives.length) })}
                    </button>
                  ) : (
                    <p className="text-[11px] text-[var(--fg-muted)]">
                      {t('library.allShown', { count: formatCount('book', archives.length) })}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
