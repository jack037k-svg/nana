import { useEffect, useMemo, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Check } from 'lucide-react';
import type { TagStat } from '@/api/types';
import { getNamespaceColorClass } from '@/components/TagChip';
import { useI18n } from '@/i18n';
import { namespaceLabel, normalizeTagKey } from '@/lib/tags';
import type { DisplayTagItem } from './useTagBrowser';

type DirectoryRow =
  | {
      kind: 'header';
      key: string;
      namespace: string;
      totalCount: number;
      isReserved: boolean;
      selectableItems: DisplayTagItem[];
      isFirst: boolean;
    }
  | {
      kind: 'chips';
      key: string;
      namespace: string;
      isReserved: boolean;
      items: DisplayTagItem[];
      isLast: boolean;
    };

const CHIPS_PER_ROW_DEFAULT = 24;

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
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  useEffect(() => {
    const updateMargin = () => {
      const el = containerRef.current;
      if (!el) return;
      const next = Math.round(el.getBoundingClientRect().top + window.scrollY);
      setScrollMargin((prev) => (prev === next ? prev : next));
    };
    updateMargin();
    window.addEventListener('resize', updateMargin);
    return () => window.removeEventListener('resize', updateMargin);
  }, [groups.length]);

  const rows = useMemo<DirectoryRow[]>(() => {
    const out: DirectoryRow[] = [];
    groups.forEach((g, groupIdx) => {
      const isReserved = g.namespace === 'date_added';
      out.push({
        kind: 'header',
        key: `h:${g.namespace}`,
        namespace: g.namespace,
        totalCount: g.items.length,
        isReserved,
        selectableItems: isReserved ? [] : g.items,
        isFirst: groupIdx === 0,
      });
      for (let i = 0; i < g.items.length; i += CHIPS_PER_ROW_DEFAULT) {
        const chunk = g.items.slice(i, i + CHIPS_PER_ROW_DEFAULT);
        out.push({
          kind: 'chips',
          key: `c:${g.namespace}:${i}`,
          namespace: g.namespace,
          isReserved,
          items: chunk,
          isLast: i + CHIPS_PER_ROW_DEFAULT >= g.items.length,
        });
      }
    });
    return out;
  }, [groups]);

  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (index) => (rows[index]?.kind === 'header' ? 56 : 120),
    overscan: 6,
    scrollMargin,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, rows.length, managing]);

  return (
    <div ref={containerRef} className="w-full">
      <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
        {virtualizer.getVirtualItems().map((vRow) => {
          const row = rows[vRow.index];
          if (!row) return null;

          return (
            <div
              key={row.key}
              data-index={vRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${vRow.start - virtualizer.options.scrollMargin}px)`,
              }}
            >
              {row.kind === 'header' ? (
                <div
                  className={`${row.isFirst ? '' : 'mt-3.5 sm:mt-4'} flex items-center justify-between gap-2 rounded-t-3xl bg-[var(--surface)] px-4 pb-3 pt-4 sm:px-5 sm:pt-5`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`${getNamespaceColorClass(row.namespace)} flex shrink-0 items-center`}>
                      <span className="tag-chip-dot h-2 w-2 rounded-full" />
                    </span>
                    <h2 className="truncate text-sm font-bold text-[var(--fg)]">
                      {namespaceLabel(row.namespace, locale)}
                    </h2>
                    <span className="shrink-0 text-xs tabular-nums text-[var(--fg-muted)]">
                      {row.totalCount}
                    </span>
                  </div>

                  {managing &&
                    (row.isReserved ? (
                      <span className="shrink-0 text-[11px] font-medium text-[var(--fg-muted)]">
                        {t('tags.reservedReadOnly')}
                      </span>
                    ) : (
                      onToggleSelectNamespace && (
                        <button
                          type="button"
                          onClick={() => onToggleSelectNamespace(row.namespace, row.selectableItems)}
                          className="shrink-0 whitespace-nowrap text-xs font-semibold text-[var(--accent)] transition hover:opacity-80"
                        >
                          {row.selectableItems.length > 0 &&
                          row.selectableItems.every((it) =>
                            selectedKeys?.has(normalizeTagKey(it.stat.namespace, it.stat.text))
                          )
                            ? t('tags.deselectAll')
                            : t('tags.selectAll')}
                        </button>
                      )
                    ))}
                </div>
              ) : (
                <div
                  className={`flex flex-wrap gap-2 bg-[var(--surface)] px-4 sm:px-5 ${
                    row.isLast ? 'rounded-b-3xl pb-4 sm:pb-5' : 'pb-2'
                  }`}
                >
                  {row.items.map(({ stat, displayLabel }) => {
                    const key = normalizeTagKey(stat.namespace, stat.text);
                    const selected = Boolean(managing && selectedKeys?.has(key));
                    const locked = managing && row.isReserved;

                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={locked}
                        aria-pressed={managing && !row.isReserved ? selected : undefined}
                        onClick={() => {
                          if (managing) {
                            if (!row.isReserved) onToggleSelect?.(stat);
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
                        {selected && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2.75} />
                        )}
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
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
