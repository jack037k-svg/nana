import { memo, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Play, RefreshCw, Shuffle, Sparkles, UserRound } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive } from '@/api/types';
import { HorizontalArchiveShelf } from '@/components/HorizontalArchiveShelf';
import { useI18n } from '@/i18n';
import { extractContinueReading, extractNewArrivals, pickRandomArtistTags } from '@/lib/homeShelves';
import { createSeededRng } from '@/lib/random';
import { formatTagQuery } from '@/lib/tags';
import { queryKeys } from '@/queries/keys';
import { useTagStats } from '@/queries/library';
import { recordTagInteraction } from '@/stores/frequentTags';
import { useSettings } from '@/stores/settings';

interface HomeShelvesProps {
  recentArchives?: Archive[];
  isLoadingRecent?: boolean;
  onOpen: (archive: Archive, sourceList?: Archive[]) => void;
  onDetails: (archive: Archive) => void;
}

const SHELF_LIMIT = 12;
const ARTIST_ROW_COUNT = 3;
const HAS_CONTINUE_KEY = 'nana.home.hasContinue.v1';

function readHadContinueBefore(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(HAS_CONTINUE_KEY) === '1';
  } catch {
    return false;
  }
}

export const HomeShelves = memo(function HomeShelves({
  recentArchives,
  isLoadingRecent = false,
  onOpen,
  onDetails,
}: HomeShelvesProps) {
  const navigate = useNavigate();
  const settings = useSettings();
  const { t, formatCount } = useI18n();
  const [randomSeed, setRandomSeed] = useState(0);
  const [baseArtistSeed] = useState(() => Math.floor(Math.random() * 0x7fffffff));
  const [artistRoll, setArtistRoll] = useState(0);
  const [hadContinueBefore] = useState(readHadContinueBefore);

  const { data: randomRes, isFetching: isFetchingRandom } = useQuery({
    queryKey: queryKeys.randomArchives(randomSeed),
    queryFn: () => api.searchRandom({ count: SHELF_LIMIT }),
    staleTime: 120_000,
    enabled: settings.showHomeRandom,
  });

  const { data: newArrivalsRes, isLoading: isLoadingNew } = useQuery({
    queryKey: queryKeys.homeNewArrivals,
    queryFn: () =>
      api.search({ start: 0, length: SHELF_LIMIT, sortby: 'date_added', order: 'desc', groupby_tanks: false }),
    staleTime: 2 * 60_000,
    enabled: settings.showHomeNew,
  });

  const { data: tagStats = [], isLoading: isLoadingTagStats } = useTagStats(settings.showHomeArtists);

  const pickedArtists = useMemo(() => {
    if (!settings.showHomeArtists) return [];
    const rng = createSeededRng(baseArtistSeed + artistRoll * 2654435761);
    return pickRandomArtistTags(tagStats, ARTIST_ROW_COUNT, rng);
  }, [settings.showHomeArtists, tagStats, baseArtistSeed, artistRoll]);

  const artistQueries = useMemo(() => pickedArtists.map((a) => a.query), [pickedArtists]);

  const { data: artistPreviewsRes, isLoading: isLoadingArtists } = useQuery({
    queryKey: queryKeys.homeArtistPreviews(artistQueries),
    queryFn: () => api.getTagPreviews(artistQueries, SHELF_LIMIT),
    staleTime: 5 * 60_000,
    enabled: settings.showHomeArtists && artistQueries.length > 0,
  });

  const continueItems = useMemo(
    () => (settings.showHomeContinue ? extractContinueReading(recentArchives ?? [], SHELF_LIMIT) : []),
    [settings.showHomeContinue, recentArchives]
  );

  useEffect(() => {
    if (!settings.showHomeContinue || recentArchives === undefined) return;
    try {
      localStorage.setItem(HAS_CONTINUE_KEY, continueItems.length > 0 ? '1' : '0');
    } catch {
      // Ignore storage write errors
    }
  }, [settings.showHomeContinue, recentArchives, continueItems.length]);

  const randomItems = randomRes?.data ?? [];

  const newArrivals = useMemo(
    () => extractNewArrivals(newArrivalsRes?.data ?? [], SHELF_LIMIT),
    [newArrivalsRes?.data]
  );

  const openArtistSearch = (artistName: string) => {
    recordTagInteraction('artist', artistName);
    navigate(`/?q=${encodeURIComponent(formatTagQuery('artist', artistName))}`);
  };

  const showContinueSkeleton =
    settings.showHomeContinue && isLoadingRecent && hadContinueBefore && continueItems.length === 0;
  const showContinueShelf = settings.showHomeContinue && (continueItems.length > 0 || showContinueSkeleton);
  const showRandomShelf = settings.showHomeRandom && (isFetchingRandom || randomItems.length > 0);
  const showNewShelf = settings.showHomeNew && (isLoadingNew || newArrivals.length > 0);
  const showArtistSkeletons = settings.showHomeArtists && isLoadingTagStats && pickedArtists.length === 0;

  const hasVisibleContent =
    showContinueShelf ||
    showRandomShelf ||
    showNewShelf ||
    showArtistSkeletons ||
    (settings.showHomeArtists && pickedArtists.length > 0);

  if (!hasVisibleContent) return null;

  return (
    <div className="mb-4 flex flex-col gap-3.5 sm:mb-6 sm:gap-4">
      {showContinueShelf && (
        <HorizontalArchiveShelf
          title={t('shelf.continueReading')}
          icon={<Play className="h-4 w-4 fill-current" />}
          badgeText={continueItems.length > 0 ? formatCount('book', continueItems.length) : undefined}
          archives={continueItems}
          loading={showContinueSkeleton}
          skeletonCount={4}
          prioritizeFirst={3}
          onHeaderClick={() => navigate('/history')}
          onViewAll={() => navigate('/history')}
          viewAllLabel={t('shelf.viewHistoryArrow')}
          onOpen={onOpen}
          onDetails={onDetails}
        />
      )}

      {showRandomShelf && (
        <HorizontalArchiveShelf
          title={t('shelf.random')}
          icon={<Shuffle className="h-4 w-4" />}
          archives={randomItems}
          loading={isFetchingRandom}
          prioritizeFirst={3}
          headerAction={
            <button
              type="button"
              onClick={() => setRandomSeed((s) => s + 1)}
              disabled={isFetchingRandom}
              className="rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:opacity-50"
              title={t('shelf.shuffle')}
              aria-label={t('shelf.shuffleRandom')}
            >
              <RefreshCw className={`h-4 w-4 ${isFetchingRandom ? 'animate-spin' : ''}`} />
            </button>
          }
          onOpen={onOpen}
          onDetails={onDetails}
        />
      )}

      {showNewShelf && (
        <HorizontalArchiveShelf
          title={t('shelf.newArrivals')}
          icon={<Sparkles className="h-4 w-4" />}
          archives={newArrivals}
          loading={isLoadingNew}
          prioritizeFirst={!showContinueShelf || !showRandomShelf ? 3 : 0}
          onOpen={onOpen}
          onDetails={onDetails}
        />
      )}

      {showArtistSkeletons &&
        Array.from({ length: ARTIST_ROW_COUNT }).map((_, idx) => (
          <HorizontalArchiveShelf
            key={`artist-skeleton-${idx}`}
            title=""
            icon={<UserRound className="h-4 w-4" />}
            archives={[]}
            loading
            skeletonCount={4}
            deferRender
            onOpen={onOpen}
            onDetails={onDetails}
          />
        ))}

      {settings.showHomeArtists &&
        pickedArtists.map((artist, idx) => {
          const preview = artistPreviewsRes?.previews[artist.query];
          const works = preview?.archives ?? [];
          const totalCount = preview ? preview.total : artist.totalCount;
          return (
            <HorizontalArchiveShelf
              key={artist.key}
              title={artist.name}
              icon={<UserRound className="h-4 w-4" />}
              badgeText={formatCount('book', totalCount)}
              archives={works}
              loading={isLoadingArtists && works.length === 0}
              skeletonCount={Math.min(Math.max(totalCount, 2), 6)}
              totalCount={totalCount}
              deferRender
              onHeaderClick={() => openArtistSearch(artist.name)}
              onViewAll={() => openArtistSearch(artist.name)}
              headerAction={
                idx === 0 ? (
                  <button
                    type="button"
                    onClick={() => setArtistRoll((r) => r + 1)}
                    className="rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    title={t('shelf.switchArtists')}
                    aria-label={t('shelf.switchArtists')}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                ) : undefined
              }
              onOpen={(arc, list) => {
                recordTagInteraction('artist', artist.name);
                onOpen(arc, list);
              }}
              onDetails={onDetails}
            />
          );
        })}
    </div>
  );
});
