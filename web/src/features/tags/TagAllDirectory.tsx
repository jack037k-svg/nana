import { Check } from 'lucide-react';
import type { TagStat } from '@/api/types';
import { getNamespaceColorClass } from '@/components/TagChip';
import { useI18n } from '@/i18n';
import { namespaceLabel, normalizeTagKey } from '@/lib/tags';
import type { DisplayTagItem } from './useTagBrowser';

export function TagAllDirectory({
  groups,
  managing = false,
  selectedKeys,
  onOpenTag,
  onToggleSelect,
  onToggleSelectNamespace,
}: {
  groups: { namespace: string; items: DisplayTagItem[] }[];
  managing?: boolean;
  selectedKeys?: ReadonlySet<string>;
  onOpenTag: (stat: TagStat) => void;
  onToggleSelect?: (stat: TagStat) => void;
  onToggleSelectNamespace?: (namespace: string, items: DisplayTagItem[]) => void;
}) {
  const { locale, t } = useI18n();

  return (
    <div className="flex flex-col gap-3.5 sm:gap-4">
      {groups.map((g) => {
        const isReserved = g.namespace === 'date_added';
        const nsClass = getNamespaceColorClass(g.namespace);
        const selectableItems = isReserved ? [] : g.items;
        const allSelected =
          managing &&
          !isReserved &&
          selectableItems.length > 0 &&
          selectableItems.every((it) =>
            selectedKeys?.has(normalizeTagKey(it.stat.namespace, it.stat.text))
          );

        return (
          <section
            key={g.namespace}
            className="rounded-3xl bg-[var(--surface)] p-4 sm:p-5"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className={`${nsClass} flex shrink-0 items-center`}>
                  <span className="tag-chip-dot h-2 w-2 rounded-full" />
                </span>
                <h2 className="truncate text-sm font-bold text-[var(--fg)]">
                  {namespaceLabel(g.namespace, locale)}
                </h2>
                <span className="shrink-0 text-xs tabular-nums text-[var(--fg-muted)]">
                  {g.items.length}
                </span>
              </div>

              {managing &&
                (isReserved ? (
                  <span className="shrink-0 text-[11px] font-medium text-[var(--fg-muted)]">
                    {t('tags.reservedReadOnly')}
                  </span>
                ) : (
                  onToggleSelectNamespace && (
                    <button
                      type="button"
                      onClick={() => onToggleSelectNamespace(g.namespace, selectableItems)}
                      className="shrink-0 whitespace-nowrap text-xs font-semibold text-[var(--accent)] transition hover:opacity-80"
                    >
                      {allSelected ? t('tags.deselectAll') : t('tags.selectAll')}
                    </button>
                  )
                ))}
            </div>

            <div className="flex flex-wrap gap-2">
              {g.items.map(({ stat, displayLabel }) => {
                const key = normalizeTagKey(stat.namespace, stat.text);
                const selected = Boolean(managing && selectedKeys?.has(key));
                const locked = managing && isReserved;

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={locked}
                    aria-pressed={managing && !isReserved ? selected : undefined}
                    onClick={() => {
                      if (managing) {
                        if (!isReserved) onToggleSelect?.(stat);
                      } else {
                        onOpenTag(stat);
                      }
                    }}
                    className={`inline-flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-left text-xs font-medium transition active:scale-[0.97] disabled:opacity-45 ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]'
                        : 'border-transparent bg-[var(--surface-2)] text-[var(--fg)] hover:bg-[var(--surface-3)]'
                    }`}
                  >
                    {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.75} />}
                    <span className="truncate">{displayLabel}</span>
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        selected ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
                      }`}
                    >
                      {stat.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
