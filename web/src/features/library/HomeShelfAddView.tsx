import { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Play,
  Shuffle,
  Sparkles,
  Star,
  Tag,
  UserRound,
} from 'lucide-react';
import type { HomeShelf, HomeShelfSort } from '@/api/types';
import { useI18n } from '@/i18n';
import { createNewShelfId, SHELF_LIMIT_OPTIONS } from '@/lib/homeShelves';
import { extractCategoryStats } from '@/lib/tags';
import { useTagStats } from '@/queries/library';

interface HomeShelfAddViewProps {
  existingShelves: readonly HomeShelf[];
  remainingSlots: number;
  onAddShelves: (shelves: HomeShelf[]) => void;
  onOpenCustomDetail: (draft: HomeShelf) => void;
}

export function HomeShelfAddView({
  existingShelves,
  remainingSlots,
  onAddShelves,
  onOpenCustomDetail,
}: HomeShelfAddViewProps) {
  const { locale, t, formatNumber } = useI18n();
  const { data: tagStats = [] } = useTagStats(true);
  const categories = useMemo(() => extractCategoryStats(tagStats, locale), [tagStats, locale]);

  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [bulkSort, setBulkSort] = useState<HomeShelfSort>('random');
  const [bulkLimit, setBulkLimit] = useState<number>(12);

  const existingCategorySet = useMemo(() => {
    const set = new Set<string>();
    for (const s of existingShelves) {
      if (
        s.type === 'query' &&
        s.category?.trim() &&
        !s.filter?.trim() &&
        !s.newOnly &&
        !s.favoriteOnly &&
        !s.hideCompleted &&
        !s.untaggedOnly
      ) {
        set.add(s.category.trim().toLowerCase());
      }
    }
    return set;
  }, [existingShelves]);

  const presets: Array<{
    key: string;
    label: string;
    desc: string;
    icon: typeof Shuffle;
    build: () => HomeShelf;
  }> = [
    {
      key: 'random',
      label: t('shelf.random'),
      desc: t('homeEditor.presetRandomDesc'),
      icon: Shuffle,
      build: () => ({ id: createNewShelfId(), type: 'query', visible: true, sort: 'random', order: 'desc', limit: 12 }),
    },
    {
      key: 'new',
      label: t('shelf.newArrivals'),
      desc: t('homeEditor.presetNewDesc'),
      icon: Sparkles,
      build: () => ({ id: createNewShelfId(), type: 'query', visible: true, sort: 'dateAdded', order: 'desc', limit: 12 }),
    },
    {
      key: 'favorites',
      label: t('nav.favorites'),
      desc: t('homeEditor.presetFavoritesDesc'),
      icon: Star,
      build: () => ({
        id: createNewShelfId(),
        type: 'query',
        visible: true,
        favoriteOnly: true,
        sort: 'favoritedAt',
        order: 'desc',
        limit: 12,
      }),
    },
    {
      key: 'unread-random',
      label: t('homeEditor.presetUnreadRandom'),
      desc: t('homeEditor.presetUnreadRandomDesc'),
      icon: Shuffle,
      build: () => ({
        id: createNewShelfId(),
        type: 'query',
        visible: true,
        newOnly: true,
        sort: 'random',
        order: 'desc',
        limit: 12,
      }),
    },
    {
      key: 'continue',
      label: t('shelf.continueReading'),
      desc: t('homeEditor.presetContinueDesc'),
      icon: Play,
      build: () => ({ id: createNewShelfId(), type: 'continue', visible: true, limit: 12 }),
    },
    {
      key: 'random-artists',
      label: t('homeEditor.presetRandomArtists'),
      desc: t('homeEditor.presetRandomArtistsDesc'),
      icon: UserRound,
      build: () => ({ id: createNewShelfId(), type: 'random_artists', visible: true, rowCount: 3, limit: 12 }),
    },
  ];

  const toggleCategory = (name: string) => {
    setSelectedCategories((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  };

  const handleBulkAdd = () => {
    if (selectedCategories.length === 0 || remainingSlots <= 0) return;
    const toAdd = selectedCategories.slice(0, remainingSlots).map<HomeShelf>((cat) => ({
      id: createNewShelfId(),
      type: 'query',
      visible: true,
      category: cat,
      sort: bulkSort,
      order: bulkSort === 'title' ? 'asc' : 'desc',
      limit: bulkLimit,
    }));
    onAddShelves(toAdd);
  };

  const canAddMore = remainingSlots > 0;

  return (
    <div className="space-y-5">
      {/* Quick Presets */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-[var(--fg-muted)]">{t('homeEditor.presetsHeading')}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {presets.map((preset) => {
            const Icon = preset.icon;
            return (
              <button
                key={preset.key}
                type="button"
                disabled={!canAddMore}
                onClick={() => onAddShelves([preset.build()])}
                className="flex items-start gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left transition hover:border-[var(--accent)]/60 disabled:opacity-45"
              >
                <span className="mt-0.5 shrink-0 text-[var(--accent)]">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[var(--fg)]">{preset.label}</span>
                  <span className="mt-0.5 block text-[11px] text-[var(--fg-muted)]">{preset.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bulk Category Add */}
      {categories.length > 0 && (
        <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
          <div>
            <div className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.bulkCategoryHeading')}</div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{t('homeEditor.bulkCategoryDesc')}</div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => {
              const selected = selectedCategories.includes(cat.text);
              const alreadyAdded = existingCategorySet.has(cat.text.trim().toLowerCase());
              return (
                <button
                  key={cat.text}
                  type="button"
                  onClick={() => toggleCategory(cat.text)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    selected
                      ? 'bg-[var(--accent)] text-white'
                      : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--accent)]/60'
                  }`}
                >
                  {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                  <span>{cat.text}</span>
                  <span className={`tabular-nums text-[11px] ${selected ? 'text-white/85' : 'text-[var(--fg-muted)]'}`}>
                    {formatNumber(cat.count)}
                  </span>
                  {alreadyAdded && (
                    <span className={`text-[10px] ${selected ? 'text-white/80' : 'text-[var(--fg-muted)]'}`}>
                      ({t('homeEditor.categoryAddedBadge')})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2.5">
            <select
              value={bulkSort}
              onChange={(e) => setBulkSort(e.target.value as HomeShelfSort)}
              aria-label={t('homeEditor.sortLabel')}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-semibold"
            >
              <option value="random">{t('sort.random')}</option>
              <option value="dateAdded">{t('sort.dateAdded')}</option>
              <option value="title">{t('sort.title')}</option>
            </select>

            <select
              value={bulkLimit}
              onChange={(e) => setBulkLimit(Number(e.target.value))}
              aria-label={t('homeEditor.limitLabel')}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-semibold"
            >
              {SHELF_LIMIT_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {t('homeEditor.maxItems', { count: n })}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={selectedCategories.length === 0 || !canAddMore}
              onClick={handleBulkAdd}
              className="ml-auto rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-40"
            >
              {t('homeEditor.addSelectedCategories', { count: selectedCategories.length })}
            </button>
          </div>
          {selectedCategories.length > remainingSlots && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              {t('homeEditor.maxShelvesWarning', { max: remainingSlots })}
            </p>
          )}
        </div>
      )}

      {/* Custom Query */}
      <button
        type="button"
        disabled={!canAddMore}
        onClick={() =>
          onOpenCustomDetail({
            id: createNewShelfId(),
            type: 'query',
            visible: true,
            sort: 'random',
            order: 'desc',
            limit: 12,
          })
        }
        className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left transition hover:border-[var(--accent)]/60 disabled:opacity-45"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Tag className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-[var(--fg)]">{t('homeEditor.customQueryTitle')}</div>
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">{t('homeEditor.customQueryDesc')}</div>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
      </button>
    </div>
  );
}
