import type { TagStat } from '@/api/types';
import { useI18n } from '@/i18n';

interface CategoryChipBarProps {
  categories: readonly TagStat[];
  activeCategory?: string;
  onSelect: (category: string | null) => void;
  showCount?: boolean;
}

export function CategoryChipBar({
  categories,
  activeCategory,
  onSelect,
  showCount = true,
}: CategoryChipBarProps) {
  const { t, formatNumber } = useI18n();

  if (categories.length === 0) return null;

  const activeLower = activeCategory?.trim().toLowerCase() ?? '';

  return (
    <div className="no-scrollbar mb-3 flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:mb-4 sm:flex-wrap sm:overflow-x-visible">
      <button
        type="button"
        onClick={() => onSelect(null)}
        className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
          !activeLower
            ? 'bg-[var(--fg)] text-[var(--bg)] shadow-2xs'
            : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
        }`}
      >
        {t('common.all')}
      </button>
      {categories.map((cat) => {
        const selected = activeLower === cat.text.trim().toLowerCase();
        return (
          <button
            key={cat.text}
            type="button"
            onClick={() => onSelect(selected ? null : cat.text)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              selected
                ? 'bg-[var(--accent)] text-white shadow-2xs'
                : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
            }`}
          >
            <span>{cat.text}</span>
            {showCount && (
              <span className={`tabular-nums text-[11px] ${selected ? 'text-white/85' : 'opacity-65'}`}>
                {formatNumber(cat.count)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
