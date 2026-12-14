import { useI18n, type MessageKey } from '@/i18n';
import { updateSettings, useSettings, type ShelfThumbSize } from '@/stores/settings';
import type { LibraryFilterState } from './useLibrarySearch';

const HOME_SHELF_TOGGLES: readonly [
  'showHomeContinue' | 'showHomeRandom' | 'showHomeNew' | 'showHomeArtists',
  MessageKey,
][] = [
  ['showHomeContinue', 'filter.homeContinue'],
  ['showHomeRandom', 'filter.homeRandom'],
  ['showHomeNew', 'filter.homeNew'],
  ['showHomeArtists', 'filter.homeArtists'],
];

const SHELF_SIZES: readonly [ShelfThumbSize, MessageKey][] = [
  ['sm', 'size.sm'],
  ['md', 'size.md'],
  ['lg', 'size.lg'],
];

interface SearchFilterPanelProps {
  state: LibraryFilterState;
  onChange: (patch: Partial<LibraryFilterState>) => void;
}

export function SearchFilterPanel({ state, onChange }: SearchFilterPanelProps) {
  const settings = useSettings();
  const { t } = useI18n();

  return (
    <div className="mt-2 space-y-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-md">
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
          onClick={() => updateSettings({ groupByTanks: !settings.groupByTanks })}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            settings.groupByTanks ? 'bg-[var(--fg)] text-[var(--bg)]' : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
          }`}
        >
          {t('filter.groupByTanks')}
        </button>
        <button
          type="button"
          onClick={() => updateSettings({ showRandomCarousel: !settings.showRandomCarousel })}
          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            settings.showRandomCarousel
              ? 'bg-[var(--fg)] text-[var(--bg)]'
              : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
          }`}
        >
          {t('filter.showHomeShelves')}
        </button>
      </div>

      {settings.showRandomCarousel && (
        <div className="space-y-2.5 border-t border-[var(--border)] pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold text-[var(--fg-muted)]">
              {t('filter.homeShelvesLabel')}
            </span>
            {HOME_SHELF_TOGGLES.map(([key, labelKey]) => {
              const active = settings[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => updateSettings({ [key]: !active })}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40'
                      : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
                  }`}
                >
                  {t(labelKey)}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--fg-muted)]">{t('filter.shelfThumbSize')}</span>
            <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--bg)] p-0.5">
              {SHELF_SIZES.map(([size, labelKey]) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => updateSettings({ shelfThumbSize: size })}
                  className={`rounded-full px-3 py-0.5 text-[11px] font-semibold transition ${
                    settings.shelfThumbSize === size
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {t(labelKey)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
