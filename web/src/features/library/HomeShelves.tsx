import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Play, RefreshCw, UserRound } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive, HomeShelf } from '@/api/types';
import { HorizontalArchiveShelf } from '@/components/HorizontalArchiveShelf';
import { useInViewOnce } from '@/hooks/useInViewOnce';
import { useI18n } from '@/i18n';
import { extractContinueReading, pickRandomArtistTags, resolveShelfTitle } from '@/lib/homeShelves';
import { createSeededRng } from '@/lib/random';
import { formatTagQuery } from '@/lib/tags';
import { queryKeys } from '@/queries/keys';
import { useTagStats } from '@/queries/library';
import { recordTagInteraction } from '@/stores/frequentTags';
import { HomeShelfRow } from './HomeShelfRow';

interface HomeShelvesProps {
  shelves: HomeShelf[];
  recentArchives?: Archive[];
  isLoadingRecent?: boolean;
  onOpen: (archive: Archive, sourceList?: Archive[]) => void;
  onDetails: (archive: Archive) => void;
}

const HAS_CONTINUE_KEY = 'nana.home.hasContinue.v1';

function readHadContinueBefore(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(HAS_CONTINUE_KEY) === '1';
  } catch {
    return false;
  }
}

interface RandomArtistsShelfGroupProps {
  shelf: HomeShelf;
  initialInView: boolean;
  onOpen: (archive: Archive, sourceList?: Archive[]) => void;
  onDetails: (archive: Archive) => void;
}

const RandomArtistsShelfGroup = memo(function RandomArtistsShelfGroup({
  shelf,
  initialInView,
  onOpen,
  onDetails,
}: RandomArtistsShelfGroupProps) {
  const navigate = useNavigate();
  const { t, formatCount } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const inView = useInViewOnce(containerRef, { rootMargin: '350px 0px', initialInView });
  const [baseArtistSeed] = useState(() => Math.floor(Math.random() * 0x7fffffff));
  const [artistRoll, setArtistRoll] = useState(0);

  const rowCount = shelf.rowCount ?? 3;
  const limit = shelf.limit ?? 12;

  const { data: tagStats = [], isLoading: isLoadingTagStats } = useTagStats(inView);

  const pickedArtists = useMemo(() => {
    if (!inView) return [];
    const rng = createSeededRng(baseArtistSeed + artistRoll * 2654435761);
    return pickRandomArtistTags(tagStats, rowCount, rng);
  }, [inView, tagStats, baseArtistSeed, artistRoll, rowCount]);

  const artistQueries = useMemo(() => pickedArtists.map((a) => a.query), [pickedArtists]);

  const { data: artistPreviewsRes, isLoading: isLoadingArtists } = useQuery({
    queryKey: queryKeys.homeArtistPreviews(limit, artistQueries),
    queryFn: () => api.getTagPreviews(artistQueries, limit),
    staleTime: 5 * 60_000,
    enabled: inView && artistQueries.length > 0,
  });

  const openArtistSearch = (artistName: string) => {
    recordTagInteraction('artist', artistName);
    navigate(`/?q=${encodeURIComponent(formatTagQuery('artist', artistName))}`);
  };

  const showSkeletons = !inView || (isLoadingTagStats && pickedArtists.length === 0);

  return (
    <div ref={containerRef} className="flex flex-col gap-3.5 sm:gap-4">
      {showSkeletons &&
        Array.from({ length: rowCount }).map((_, idx) => (
          <HorizontalArchiveShelf
            key={`${shelf.id}-skeleton-${idx}`}
            title=""
            icon={<UserRound className="h-4 w-4" />}
            archives={[]}
            loading
            skeletonCount={4}
            deferRender={!initialInView}
            onOpen={onOpen}
            onDetails={onDetails}
          />
        ))}

      {!showSkeletons &&
        pickedArtists.map((artist, idx) => {
          const preview = artistPreviewsRes?.previews[artist.query];
          const works = preview?.archives ?? [];
          const totalCount = preview ? preview.total : artist.totalCount;
          return (
            <HorizontalArchiveShelf
              key={`${shelf.id}-${artist.key}`}
              title={artist.name}
              icon={<UserRound className="h-4 w-4" />}
              badgeText={formatCount('book', totalCount)}
              archives={works}
              loading={isLoadingArtists && works.length === 0}
              skeletonCount={Math.min(Math.max(totalCount, 2), 6)}
              totalCount={totalCount}
              deferRender={!initialInView || idx > 0}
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

export const HomeShelves = memo(function HomeShelves({
  shelves,
  recentArchives,
  isLoadingRecent = false,
  onOpen,
  onDetails,
}: HomeShelvesProps) {
  const navigate = useNavigate();
  const { t, formatCount } = useI18n();
  const [hadContinueBefore] = useState(readHadContinueBefore);

  const visibleShelves = useMemo(() => shelves.filter((s) => s.visible), [shelves]);
  const hasContinueShelf = useMemo(
    () => visibleShelves.some((s) => s.type === 'continue'),
    [visibleShelves]
  );

  const maxContinueLimit = useMemo(() => {
    let max = 12;
    for (const s of visibleShelves) {
      if (s.type === 'continue' && (s.limit ?? 12) > max) {
        max = s.limit ?? 12;
      }
    }
    return max;
  }, [visibleShelves]);

  useEffect(() => {
    if (!hasContinueShelf || recentArchives === undefined) return;
    const count = extractContinueReading(recentArchives, maxContinueLimit).length;
    try {
      localStorage.setItem(HAS_CONTINUE_KEY, count > 0 ? '1' : '0');
    } catch {
      // Ignore storage write errors
    }
  }, [hasContinueShelf, recentArchives, maxContinueLimit]);

  if (visibleShelves.length === 0) return null;

  return (
    <div className="mb-4 flex flex-col gap-3.5 sm:mb-6 sm:gap-4">
      {visibleShelves.map((shelf, index) => {
        const initialInView = index < 3;
        const prioritizeFirst = index === 0 ? 3 : index === 1 ? 2 : 0;

        if (shelf.type === 'continue') {
          const items = extractContinueReading(recentArchives ?? [], shelf.limit ?? 12);
          const showSkeleton = isLoadingRecent && hadContinueBefore && items.length === 0;
          if (items.length === 0 && !showSkeleton) {
            return null;
          }
          return (
            <HorizontalArchiveShelf
              key={shelf.id}
              title={resolveShelfTitle(shelf, t)}
              icon={<Play className="h-4 w-4 fill-current" />}
              badgeText={items.length > 0 ? formatCount('book', items.length) : undefined}
              archives={items}
              loading={showSkeleton}
              skeletonCount={4}
              prioritizeFirst={prioritizeFirst}
              onHeaderClick={() => navigate('/history')}
              onViewAll={() => navigate('/history')}
              viewAllLabel={t('shelf.viewHistoryArrow')}
              onOpen={onOpen}
              onDetails={onDetails}
            />
          );
        }

        if (shelf.type === 'random_artists') {
          return (
            <RandomArtistsShelfGroup
              key={shelf.id}
              shelf={shelf}
              initialInView={initialInView}
              onOpen={onOpen}
              onDetails={onDetails}
            />
          );
        }

        return (
          <HomeShelfRow
            key={shelf.id}
            shelf={shelf}
            initialInView={initialInView}
            prioritizeFirst={prioritizeFirst}
            onOpen={onOpen}
            onDetails={onDetails}
          />
        );
      })}
    </div>
  );
});
