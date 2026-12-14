import type { TagStat } from '@/api/types';
import { useI18n } from '@/i18n';
import { namespaceLabel } from '@/lib/tags';
import type { DisplayTagItem } from './useTagBrowser';

export function TagAllDirectory({
  groups,
  onSelectNamespace,
  onOpenTag,
}: {
  groups: { namespace: string; items: DisplayTagItem[] }[];
  onSelectNamespace: (ns: string) => void;
  onOpenTag: (stat: TagStat) => void;
}) {
  const { locale, t, formatCount } = useI18n();

  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => (
        <section key={g.namespace} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--fg)]">
              {namespaceLabel(g.namespace, locale)}{' '}
              <span className="ml-1 text-xs font-normal text-[var(--fg-muted)]">({g.items.length})</span>
            </h2>
            <button
              type="button"
              onClick={() => onSelectNamespace(g.namespace)}
              className="shrink-0 text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              {t('tags.viewAsThumbnails')}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {g.items.slice(0, 120).map(({ stat, displayLabel }) => (
              <button
                key={`${stat.namespace ?? ''}:${stat.text}`}
                type="button"
                onClick={() => onOpenTag(stat)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-medium transition hover:bg-[var(--accent)] hover:text-white"
              >
                <span>{displayLabel}</span>
                <span className="opacity-65">{stat.weight}</span>
              </button>
            ))}
            {g.items.length > 120 && (
              <button
                type="button"
                onClick={() => onSelectNamespace(g.namespace)}
                className="inline-flex items-center rounded-full border border-dashed border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--surface-2)]"
              >
                {t('tags.viewMoreOthers', { count: formatCount('item', g.items.length - 120) })}
              </button>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
