import { useI18n } from '@/i18n';
import type { LibraryFilterState } from './useLibrarySearch';

interface SearchFilterPanelProps {
  state: LibraryFilterState;
  onChange: (patch: Partial<LibraryFilterState>) => void;
  hideFavoriteFilter?: boolean;
}

export function SearchFilterPanel({ state, onChange, hideFavoriteFilter = false }: SearchFilterPanelProps) {
  const { t } = useI18n();

  return (
    <div className="mt-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-md">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onChange({ newonly: !state.newonly })}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            state.newonly ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
          }`}
        >
          {t('filter.newOnly')}
        </button>
        {!hideFavoriteFilter && (
          <button
            type="button"
            onClick={() => onChange({ favoriteonly: !state.favoriteonly })}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              state.favoriteonly ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
            }`}
          >
            {t('filter.favoriteOnly')}
          </button>
        )}
        <button
          type="button"
          onClick={() => onChange({ hidecompleted: !state.hidecompleted })}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            state.hidecompleted ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
          }`}
        >
          {t('filter.hideCompleted')}
        </button>
        <button
          type="button"
          onClick={() => onChange({ untaggedonly: !state.untaggedonly })}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            state.untaggedonly ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
          }`}
        >
          {t('filter.untaggedOnly')}
        </button>
        <button
          type="button"
          onClick={() => onChange({ includehiddentags: !state.includehiddentags })}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            state.includehiddentags ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
          }`}
        >
          {t('filter.includeHiddenTags')}
        </button>
      </div>
    </div>
  );
}
