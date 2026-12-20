import { History, X } from 'lucide-react';
import type { TagStat } from '@/api/types';
import { TagChip } from '@/components/TagChip';
import { useI18n } from '@/i18n';
import { normalizeTagKey } from '@/lib/tags';
import { clearSearchHistory, removeSearchHistory } from '@/stores/searchHistory';

interface PopularTagEntry {
  key: string;
  namespace: string;
  text: string;
  count?: number;
}

interface SearchDropdownPanelProps {
  isTyping: boolean;
  token: string;
  excludeNext: boolean;
  onToggleExclude: () => void;
  suggestions: TagStat[];
  activeIdx: number;
  appliedKeys: Set<string>;
  visibleHistory: string[];
  popularTags: PopularTagEntry[];
  onSelectTag: (ns: string | null | undefined, text: string) => void;
  onSelectHistory: (query: string) => void;
  onClose: () => void;
}

export function SearchDropdownPanel({
  isTyping,
  token,
  excludeNext,
  onToggleExclude,
  suggestions,
  activeIdx,
  appliedKeys,
  visibleHistory,
  popularTags,
  onSelectTag,
  onSelectHistory,
  onClose,
}: SearchDropdownPanelProps) {
  const { t, formatCount } = useI18n();

  return (
    <div className="absolute left-0 right-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
      <div className="max-h-[min(65vh,460px)] divide-y divide-[var(--border)] overflow-y-auto">
        {isTyping && (
          <div className="p-3.5 sm:p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-[var(--fg)]">{t('search.tagSuggestions')}</span>
                <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--fg-muted)]">
                  {formatCount('item', suggestions.length)}
                </span>
              </div>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onToggleExclude}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  excludeNext
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-500 dark:text-rose-400'
                    : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {excludeNext ? t('search.excludeModeOn') : t('search.addWithExclude')}
              </button>
            </div>

            {suggestions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {suggestions.map((s, idx) => {
                  const key = normalizeTagKey(s.namespace, s.text);
                  return (
                    <TagChip
                      key={`${s.namespace ?? ''}:${s.text}`}
                      namespace={s.namespace}
                      text={s.text}
                      count={s.count}
                      highlight={token}
                      selected={appliedKeys.has(key)}
                      active={activeIdx === idx}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onSelectTag(s.namespace, s.text)}
                    />
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[var(--fg-muted)]">
                {t('search.noTagSuggestions', { token })}
              </p>
            )}
          </div>
        )}

        {(visibleHistory.length > 0 || popularTags.length > 0) && (
          <div className={`space-y-4 p-3.5 sm:p-4 ${isTyping ? 'bg-[var(--bg)]/45' : ''}`}>
            {visibleHistory.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--fg-muted)]">
                    {isTyping ? t('search.matchingHistory') : t('search.recentHistory')}
                  </span>
                  {!isTyping && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => clearSearchHistory()}
                      className="text-[11px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg)]"
                    >
                      {t('search.clearHistory')}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {visibleHistory.map((item) => (
                    <span
                      key={item}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--bg)] py-1 pl-2.5 pr-1 text-xs"
                    >
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onSelectHistory(item)}
                        className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--fg)] hover:text-[var(--accent)]"
                      >
                        <History className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                        <span className="truncate">{item}</span>
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSearchHistory(item);
                        }}
                        className="rounded-full p-0.5 text-[var(--fg-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                        aria-label={t('search.removeHistoryAria', { item })}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {popularTags.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--fg-muted)]">{t('search.popularTags')}</span>
                  <span className="text-[11px] text-[var(--fg-muted)]">{t('search.popularTagsHint')}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {popularTags.map((tag) => {
                    const key = normalizeTagKey(tag.namespace, tag.text);
                    return (
                      <TagChip
                        key={tag.key}
                        namespace={tag.namespace || null}
                        text={tag.text}
                        count={tag.count}
                        selected={appliedKeys.has(key)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onSelectTag(tag.namespace || null, tag.text)}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact syntax hints & close button */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--bg)]/60 px-3.5 py-2 text-[11px] text-[var(--fg-muted)] sm:px-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px]">
              Space
            </kbd>{' '}
            {t('search.hintSpace')}
          </span>
          <span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px]">
              -
            </kbd>{' '}
            {t('search.hintMinus')}
          </span>
          <span>
            <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px]">
              Enter
            </kbd>{' '}
            {t('search.hintEnter')}
          </span>
        </div>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClose}
          className="rounded-full px-2 py-0.5 font-medium text-[var(--fg-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );
}
