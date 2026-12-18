import { Eye, EyeOff } from 'lucide-react';
import type { TagStat } from '@/api/types';
import { useI18n } from '@/i18n';
import { namespaceLabel } from '@/lib/tags';
import type { DisplayTagItem } from './useTagBrowser';

export function TagAllDirectory({
  groups,
  onSelectNamespace,
  onOpenTag,
  onToggleVisibility,
  onToggleNamespaceVisibility,
}: {
  groups: { namespace: string; items: DisplayTagItem[] }[];
  onSelectNamespace: (ns: string) => void;
  onOpenTag: (stat: TagStat) => void;
  onToggleVisibility?: (stat: TagStat) => void;
  onToggleNamespaceVisibility?: (namespace: string) => void;
}) {
  const { locale, t } = useI18n();

  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => (
        <section key={g.namespace} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--fg)]">
              {namespaceLabel(g.namespace, locale)}{' '}
              <span className="ml-1 text-xs font-normal text-[var(--fg-muted)]">({g.items.length})</span>
            </h2>
            <div className="flex shrink-0 items-center gap-3">
              {onToggleNamespaceVisibility && g.namespace !== 'date_added' && (
                <button
                  type="button"
                  onClick={() => onToggleNamespaceVisibility(g.namespace)}
                  title={g.items[0]?.stat.hidden ? t('tags.showNamespace') : t('tags.hideNamespace')}
                  aria-label={g.items[0]?.stat.hidden ? t('tags.showNamespace') : t('tags.hideNamespace')}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-semibold text-[var(--fg-muted)] transition hover:text-[var(--fg)]"
                >
                  {g.items[0]?.stat.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>{g.items[0]?.stat.hidden ? t('tags.showNamespace') : t('tags.hideNamespace')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectNamespace(g.namespace)}
                className="shrink-0 text-xs font-semibold text-[var(--accent)] hover:underline"
              >
                {t('tags.viewAsThumbnails')}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {g.items.map(({ stat, displayLabel }) => (
              <span
                key={`${stat.namespace ?? ''}:${stat.text}`}
                className="inline-flex items-center gap-0.5 rounded-full bg-[var(--surface-2)] py-1.5 pl-3 pr-1.5 text-xs font-medium transition hover:bg-[var(--accent)] hover:text-white"
              >
                <button
                  type="button"
                  onClick={() => onOpenTag(stat)}
                  className="inline-flex items-center gap-1.5"
                >
                  <span>{displayLabel}</span>
                  <span className="opacity-65">{stat.count}</span>
                </button>
                {onToggleVisibility && g.namespace !== 'date_added' && (
                  <button
                    type="button"
                    onClick={() => onToggleVisibility(stat)}
                    title={stat.hidden ? t('tags.showTag') : t('tags.hideTag')}
                    aria-label={stat.hidden ? t('tags.showTag') : t('tags.hideTag')}
                    className="rounded-full p-0.5 opacity-70 transition hover:opacity-100"
                  >
                    {stat.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                )}
              </span>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
