import { memo, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Folder, RefreshCw, Shuffle, Sparkles, Star, Tag } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive, HomeShelf } from '@/api/types';
import { HorizontalArchiveShelf } from '@/components/HorizontalArchiveShelf';
import { useInViewOnce } from '@/hooks/useInViewOnce';
import { useI18n } from '@/i18n';
import {
  buildQueryShelfCacheKey,
  buildShelfDestination,
  hasQueryShelfConditions,
  mapHomeSortToSearchSort,
  resolveShelfTitle,
} from '@/lib/homeShelves';
import { normalizeSearchFilter } from '@/lib/searchQuery';
import { queryKeys } from '@/queries/keys';
import { updateSettings } from '@/stores/settings';

interface HomeShelfRowProps {
  shelf: HomeShelf;
  initialInView: boolean;
  prioritizeFirst: number;
  onOpen: (archive: Archive, sourceList?: Archive[]) => void;
  onDetails: (archive: Archive) => void;
}

function shelfIcon(shelf: HomeShelf) {
  if (shelf.favoriteOnly) return <Star className="h-4 w-4 fill-current" />;
  if ((shelf.sort ?? 'dateAdded') === 'random') return <Shuffle className="h-4 w-4" />;
  if (shelf.sort === 'dateAdded' || shelf.newOnly) return <Sparkles className="h-4 w-4" />;
  if (shelf.category?.trim()) return <Folder className="h-4 w-4" />;
  return <Tag className="h-4 w-4" />;
}

export const HomeShelfRow = memo(function HomeShelfRow({
  shelf,
  initialInView,
  prioritizeFirst,
  onOpen,
  onDetails,
}: HomeShelfRowProps) {
  const navigate = useNavigate();
  const { t, formatCount } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const inView = useInViewOnce(containerRef, { rootMargin: '350px 0px', initialInView });
  const [seed, setSeed] = useState(0);

  const isRandom = (shelf.sort ?? 'dateAdded') === 'random';
  const limit = shelf.limit ?? 12;
  const normalizedFilter = useMemo(
    () => (shelf.filter?.trim() ? normalizeSearchFilter(shelf.filter) : undefined),
    [shelf.filter]
  );
  const cacheKey = useMemo(() => buildQueryShelfCacheKey(shelf), [shelf]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: queryKeys.homeShelfQuery(cacheKey, isRandom ? seed : 0),
    queryFn: async () => {
      if (isRandom) {
        const res = await api.searchRandom({
          count: limit,
          category: shelf.category?.trim() || undefined,
          filter: normalizedFilter,
          newonly: shelf.newOnly,
          favoriteonly: shelf.favoriteOnly,
          hidecompleted: shelf.hideCompleted,
          untaggedonly: shelf.untaggedOnly,
        });
        return { items: res.items, total: res.total };
      }
      const res = await api.search({
        start: 0,
        length: limit,
        category: shelf.category?.trim() || undefined,
        filter: normalizedFilter,
        sortby: mapHomeSortToSearchSort(shelf.sort),
        order: shelf.order ?? 'desc',
        newonly: shelf.newOnly,
        favoriteonly: shelf.favoriteOnly,
        hidecompleted: shelf.hideCompleted,
        untaggedonly: shelf.untaggedOnly,
      });
      return { items: res.items, total: res.total };
    },
    staleTime: isRandom ? 120_000 : 2 * 60_000,
    enabled: inView,
  });

  const items = data?.items ?? [];
  const total = data?.total ?? 0;

  // Hide empty shelves automatically once fetched (editor modal still shows all shelves).
  if (inView && !isLoading && !isFetching && items.length === 0) {
    return null;
  }

  const showSkeleton = !inView || (isLoading && items.length === 0);
  const hasConditions = hasQueryShelfConditions(shelf);
  const title = resolveShelfTitle(shelf, t);

  const handleViewAll = () => {
    const dest = buildShelfDestination(shelf);
    if (dest.applySort) {
      updateSettings({
        librarySortBy: dest.applySort.sortby,
        librarySortOrder: dest.applySort.order,
      });
    }
    navigate(dest.to);
  };

  return (
    <div ref={containerRef}>
      <HorizontalArchiveShelf
        title={title}
        icon={shelfIcon(shelf)}
        badgeText={total > 0 ? formatCount('book', total) : undefined}
        archives={items}
        loading={showSkeleton || (isRandom && isFetching)}
        skeletonCount={Math.min(limit, 6)}
        totalCount={total > 0 ? total : undefined}
        prioritizeFirst={prioritizeFirst}
        deferRender={!initialInView}
        onHeaderClick={handleViewAll}
        onViewAll={handleViewAll}
        viewAllLabel={hasConditions ? t('common.viewAllArrow') : t('homeEditor.viewAllBooksArrow')}
        headerAction={
          isRandom ? (
            <button
              type="button"
              onClick={() => setSeed((s) => s + 1)}
              disabled={isFetching}
              className="rounded-full p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:opacity-50"
              title={t('shelf.shuffle')}
              aria-label={t('shelf.shuffleRandom')}
            >
              <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            </button>
          ) : undefined
        }
        onOpen={onOpen}
        onDetails={onDetails}
      />
    </div>
  );
});
