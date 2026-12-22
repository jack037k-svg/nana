import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, BookOpen, LoaderCircle, SlidersHorizontal, Star } from 'lucide-react';
import type { Archive } from '@/api/types';
import { AppShell } from '@/components/AppShell';
import { LoadMoreFooter } from '@/components/LoadMoreFooter';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useOpenArchive } from '@/hooks/useOpenArchive';
import { useSessionScrollRestore } from '@/hooks/useSessionScrollRestore';
import { useI18n } from '@/i18n';
import {
  buildMigratedHomePreferences,
  createDefaultHomePreferences,
  createNewShelfId,
  mapLibrarySortToHomeSort,
} from '@/lib/homeShelves';
import { extractCategoryStats } from '@/lib/tags';
import { useContinueReading, useHomePreferences, useTagStats } from '@/queries/library';
import { useToggleFavoriteMutation, useUpdateHomePreferencesMutation } from '@/queries/mutations';
import { useOverlayActions } from '@/stores/overlays';
import { clearLegacyHomeShelfFlags, readLegacyHomeShelfFlags } from '@/stores/settings';
import { CategoryChipBar } from './CategoryChipBar';
import { HomeShelves } from './HomeShelves';
import { LibrarySortHeader } from './LibrarySortHeader';
import { SearchToolbar } from './SearchToolbar';
import { useLibrarySearch } from './useLibrarySearch';
import { VirtualArchiveGrid } from './VirtualArchiveGrid';

interface LibraryViewProps {
  mode: 'all' | 'books' | 'history' | 'favorites';
}

export function LibraryView({ mode }: LibraryViewProps) {
  const { locale, t, formatNumber, formatCount, translateError } = useI18n();
  const navigate = useNavigate();
  const openArchive = useOpenArchive();
  const { openDetails, openHomeEditor } = useOverlayActions();
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const migratedRef = useRef(false);

  const isCategoryScope = mode === 'all' || mode === 'books';
  const toggleFavorite = useToggleFavoriteMutation();
  const updateHomePrefs = useUpdateHomePreferencesMutation();
  const { data: tagStats = [] } = useTagStats(isCategoryScope);
  const { data: homePrefsData, isLoading: isLoadingHomePrefs } = useHomePreferences(mode === 'all');
  const categories = useMemo(() => extractCategoryStats(tagStats, locale), [tagStats, locale]);

  const effectiveHomePrefs = useMemo(
    () => homePrefsData ?? createDefaultHomePreferences(),
    [homePrefsData]
  );

  // One-time migration from legacy pre-Phase-2 localStorage home flags into server app_settings.
  useEffect(() => {
    if (mode !== 'all' || migratedRef.current || !homePrefsData) return;
    migratedRef.current = true;
    const legacyFlags = readLegacyHomeShelfFlags();
    if (!legacyFlags) return;
    if (!homePrefsData.customized) {
      const migrated = buildMigratedHomePreferences(legacyFlags);
      if (migrated) {
        updateHomePrefs.mutate({
          body: { showAllBooks: migrated.showAllBooks, shelves: migrated.shelves },
          silent: true,
        });
      }
    }
    clearLegacyHomeShelfFlags();
  }, [mode, homePrefsData, updateHomePrefs]);

  const showAllBooksOnHome = effectiveHomePrefs.showAllBooks;

  const {
    categoryParam,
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
    selectCategory,
    handleResetView,
    buildContinuation,
  } = useLibrarySearch(mode, {
    disableDefaultHomeList: mode === 'all' && !showAllBooksOnHome,
  });

  const isHomeDashboard = mode === 'all' && !effectiveCategory && !hasActiveSearchOrFilter;
  const showAllBooksGrid = !isHomeDashboard || showAllBooksOnHome;
  const visibleConfiguredShelves = useMemo(
    () => effectiveHomePrefs.shelves.filter((s) => s.visible),
    [effectiveHomePrefs.shelves]
  );
  const hasContinueShelf = useMemo(
    () => visibleConfiguredShelves.some((s) => s.type === 'continue'),
    [visibleConfiguredShelves]
  );

  useSessionScrollRestore(showAllBooksGrid ? !isLoading : !isLoadingHomePrefs);

  useInfiniteScroll(loadMoreRef, {
    enabled: showAllBooksGrid && Boolean(hasNextPage) && !isFetchingNextPage && !isLoading,
    onLoadMore: () => void fetchNextPage(),
    rootMargin: '450px 0px',
  });

  const showHomeShelves = isHomeDashboard && visibleConfiguredShelves.length > 0;
  const { data: recentRes, isLoading: isLoadingRecent } = useContinueReading(
    showHomeShelves && hasContinueShelf
  );

  const { mutate: mutateFavorite } = toggleFavorite;
  const archivesRef = useRef(archives);
  const buildContinuationRef = useRef(buildContinuation);

  useEffect(() => {
    archivesRef.current = archives;
    buildContinuationRef.current = buildContinuation;
  }, [archives, buildContinuation]);

  const handleShelfOpen = useCallback(
    (arc: Archive, sourceList?: Archive[]) => {
      openArchive(arc, sourceList ?? [], undefined);
    },
    [openArchive]
  );

  const handleGridOpen = useCallback(
    (arc: Archive) => {
      openArchive(arc, archivesRef.current, buildContinuationRef.current());
    },
    [openArchive]
  );

  const handleToggleFavorite = useCallback(
    (arc: Archive) => {
      mutateFavorite({ archiveId: arc.id, favorite: !arc.isFavorite });
    },
    [mutateFavorite]
  );

  const canPinAsShelf = isCategoryScope && (Boolean(effectiveCategory) || hasActiveSearchOrFilter);

  const handlePinToHome = useCallback(() => {
    openHomeEditor({
      initialDraft: {
        id: createNewShelfId(),
        type: 'query',
        visible: true,
        category: effectiveCategory || undefined,
        filter: filterState.filter.trim() || undefined,
        newOnly: filterState.newonly || undefined,
        favoriteOnly: filterState.favoriteonly || undefined,
        hideCompleted: filterState.hidecompleted || undefined,
        untaggedOnly: filterState.untaggedonly || undefined,
        sort: mapLibrarySortToHomeSort(filterState.sortby),
        order: filterState.order,
        limit: 12,
      },
    });
  }, [effectiveCategory, filterState, openHomeEditor]);

  const pageTitle =
    mode === 'history'
      ? t('nav.history')
      : mode === 'favorites'
        ? t('nav.favorites')
        : mode === 'books'
          ? categoryParam || t('nav.allBooks')
          : categoryParam
            ? categoryParam
            : t('nav.home');

  const listHeading = hasActiveSearchOrFilter
    ? t('library.searchResults')
    : mode === 'favorites'
      ? t('nav.favorites')
      : mode === 'history'
        ? t('nav.history')
        : effectiveCategory
          ? effectiveCategory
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
    showAllBooksGrid
      ? knownFilteredTotal !== undefined
        ? knownFilteredTotal
        : !hasNextPage && firstPage
          ? archives.length
          : undefined
      : undefined;

  return (
    <AppShell
      title={pageTitle}
      onTitleClick={handleResetView}
      headerRight={
        <>
          {mode === 'all' && (
            <button
              type="button"
              onClick={() => openHomeEditor()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--fg-muted)] transition hover:border-[var(--accent)]/50 hover:text-[var(--fg)] sm:px-3"
              title={t('homeEditor.editHome')}
              aria-label={t('homeEditor.editHome')}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('homeEditor.editHomeShort')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate(mode === 'favorites' ? '/' : '/favorites')}
            className="rounded-full p-2 text-[var(--fg-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
            title={t('nav.favorites')}
            aria-label={t('nav.favorites')}
          >
            <Star className={`h-5 w-5 ${mode === 'favorites' ? 'fill-amber-400 text-amber-400' : ''}`} />
          </button>
        </>
      }
    >
      <SearchToolbar
        state={filterState}
        onChange={handleFilterChange}
        totalCount={toolbarTotalCount}
        hideFavoriteFilter={mode === 'favorites'}
      />

      {isCategoryScope && (
        <CategoryChipBar
          categories={categories}
          activeCategory={effectiveCategory}
          onSelect={selectCategory}
        />
      )}

      {showHomeShelves && (
        <HomeShelves
          shelves={effectiveHomePrefs.shelves}
          recentArchives={recentRes?.items}
          isLoadingRecent={isLoadingRecent}
          onOpen={handleShelfOpen}
          onDetails={openDetails}
        />
      )}

      {showAllBooksGrid ? (
        <>
          <LibrarySortHeader
            heading={listHeading}
            countLabel={listCountLabel}
            filterState={filterState}
            isRandomSort={isRandomSort}
            isRefetching={isFetching && !isFetchingNextPage}
            showFavoritedSort={mode === 'favorites' || filterState.favoriteonly}
            hideSort={mode === 'history'}
            onChangeFilter={handleFilterChange}
            onRerollRandom={rerollRandom}
            onPinToHome={canPinAsShelf ? handlePinToHome : undefined}
          />

          {error && (
            <div className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-600 dark:text-rose-400">
              {t('library.loadError', { message: translateError(error, 'common.unknownError') })}
            </div>
          )}

          {isLoading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-20 text-sm text-[var(--fg-muted)]">
              <LoaderCircle className="h-7 w-7 animate-spin text-[var(--accent)]" />
              <span>{t('library.loadingLibrary')}</span>
            </div>
          ) : (
            <>
              <VirtualArchiveGrid
                archives={archives}
                onOpen={handleGridOpen}
                onDetails={openDetails}
                onToggleFavorite={handleToggleFavorite}
              />

              {archives.length > 0 &&
                (hasNextPage || isFetchingNextPage ? (
                  <LoadMoreFooter
                    sentinelRef={loadMoreRef}
                    isFetchingNextPage={isFetchingNextPage}
                    hasNextPage={Boolean(hasNextPage)}
                    onLoadMore={() => void fetchNextPage()}
                    buttonLabel={
                      knownFilteredTotal !== undefined
                        ? t('library.loadMoreFraction', {
                            shown: formatNumber(archives.length),
                            total: formatCount('book', knownFilteredTotal),
                          })
                        : t('library.loadMoreShowing', { shown: formatCount('book', archives.length) })
                    }
                  />
                ) : (
                  <div className="mt-6 flex justify-center py-3">
                    <p className="text-[11px] text-[var(--fg-muted)]">
                      {t('library.allShown', { count: formatCount('book', archives.length) })}
                    </p>
                  </div>
                ))}
            </>
          )}
        </>
      ) : visibleConfiguredShelves.length === 0 && !isLoadingHomePrefs ? (
        <div className="mt-4 flex flex-col items-center gap-3 rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface-2)] text-[var(--accent)]">
            <SlidersHorizontal className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[var(--fg)]">{t('homeEditor.emptyHomeTitle')}</h2>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">{t('homeEditor.emptyHomeDesc')}</p>
          </div>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => openHomeEditor()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{t('homeEditor.editHome')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/books')}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-2)]"
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{t('homeEditor.viewAllBooks')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-6 flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)]/70 px-4 py-5 text-center">
          <p className="text-xs text-[var(--fg-muted)]">{t('homeEditor.allBooksHiddenNotice')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/books')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fg)] px-4 py-2 text-xs font-semibold text-[var(--bg)] transition hover:opacity-90"
            >
              <span>{t('homeEditor.viewAllBooks')}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openHomeEditor()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-2)]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{t('homeEditor.editHome')}</span>
            </button>
          </div>
        </div>
      )}
    </AppShell>
  );
}
