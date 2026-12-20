import { useMemo, useRef, useState } from 'react';
import { Filter, Search, X } from 'lucide-react';
import { SearchQueryChipInput } from '@/components/SearchQueryChipInput';
import { isImeComposingEvent, useImeSyncedSearchQuery } from '@/hooks/useImeSyncedInput';
import { useOutsideClick } from '@/hooks/useOutsideClick';
import { useTagSuggestions } from '@/hooks/useTagSuggestions';
import { useI18n } from '@/i18n';
import {
  getActiveSearchToken,
  getAppliedTagKeys,
  normalizeSearchFilter,
  parseSearchQueryToChips,
  removeActiveSearchToken,
  toggleSearchTagChip,
  upsertSearchTagChip,
} from '@/lib/searchQuery';
import { useContinueReading } from '@/queries/library';
import { recordTagInteraction } from '@/stores/frequentTags';
import { recordSearchHistory, useSearchHistory } from '@/stores/searchHistory';
import { SearchDropdownPanel } from './SearchDropdownPanel';
import { SearchFilterPanel } from './SearchFilterPanel';
import type { LibraryFilterState } from './useLibrarySearch';

export type { LibraryFilterState };

interface SearchToolbarProps {
  state: LibraryFilterState;
  onChange: (patch: Partial<LibraryFilterState>) => void;
  totalCount?: number;
  hideFavoriteFilter?: boolean;
}

export function SearchToolbar({ state, onChange, totalCount, hideFavoriteFilter = false }: SearchToolbarProps) {
  const { t, formatCount } = useI18n();
  const searchHistory = useSearchHistory();
  const [focused, setFocused] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [excludeNext, setExcludeNext] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const {
    chips,
    freeText,
    isComposingRef,
    onInputChange,
    onCompositionStart,
    onCompositionEnd,
    applyState,
    getCurrentSerialized,
  } = useImeSyncedSearchQuery(state.filter, (nextFilter) => {
    onChange({ filter: nextFilter });
  });

  const { data: recentArchivesRes } = useContinueReading(focused);

  const activeToken = useMemo(() => getActiveSearchToken(freeText), [freeText]);
  const appliedKeys = useMemo(() => {
    const keys = getAppliedTagKeys(freeText);
    for (const chip of chips) keys.add(chip.key);
    return keys;
  }, [chips, freeText]);

  const {
    candidates: suggestions,
    popularTags,
    activeIdx,
    moveActiveIndex,
    resetActiveIndex,
  } = useTagSuggestions({
    enabled: focused,
    token: activeToken.token,
    isTyping: activeToken.isTyping,
    recentArchives: recentArchivesRes?.items,
    includeHiddenTags: state.includehiddentags,
  });

  const closeSearchPanel = (commitHistory: boolean) => {
    if (commitHistory) {
      const normalized = normalizeSearchFilter(getCurrentSerialized());
      if (normalized) recordSearchHistory(normalized);
    }
    setFocused(false);
    resetActiveIndex();
    setExcludeNext(false);
  };

  useOutsideClick(containerRef, () => closeSearchPanel(true), focused);

  const visibleHistory = useMemo(() => {
    if (!activeToken.isTyping) return searchHistory;
    return searchHistory.filter((item) => item.toLowerCase().includes(activeToken.token));
  }, [searchHistory, activeToken]);

  const applyTagSelection = (ns: string | null | undefined, text: string, forceExclude = false) => {
    recordTagInteraction(ns, text);
    if (activeToken.isTyping) {
      const useExclude = forceExclude || excludeNext || activeToken.isNeg;
      const nextChips = upsertSearchTagChip(chips, ns, text, useExclude);
      const nextFreeText = removeActiveSearchToken(freeText);
      applyState(nextChips, nextFreeText, true);
    } else {
      const useExclude = forceExclude || excludeNext;
      const nextChips = toggleSearchTagChip(chips, ns, text, useExclude);
      applyState(nextChips, freeText, true);
    }
    resetActiveIndex();
    setExcludeNext(false);
    inputRef.current?.focus();
  };

  const handleRemoveChip = (key: string) => {
    const nextChips = chips.filter((c) => c.key !== key);
    applyState(nextChips, freeText, true);
    inputRef.current?.focus();
  };

  const applyHistoryItem = (query: string) => {
    recordSearchHistory(query);
    const parsed = parseSearchQueryToChips(query);
    applyState(parsed.chips, parsed.freeText, true);
    setFocused(false);
    resetActiveIndex();
    setExcludeNext(false);
    inputRef.current?.blur();
  };

  const activeFiltersCount =
    Number(state.newonly) +
    Number(!hideFavoriteFilter && state.favoriteonly) +
    Number(state.untaggedonly) +
    Number(state.hidecompleted) +
    Number(state.includehiddentags);

  const hasQuery = chips.length > 0 || freeText.length > 0;
  const placeholder =
    chips.length > 0
      ? t('search.placeholderMore')
      : totalCount !== undefined
        ? t('search.placeholderCount', { count: formatCount('item', totalCount) })
        : t('search.placeholder');

  return (
    <div ref={containerRef} className="relative mb-3 sm:mb-4">
      <SearchQueryChipInput
        variant="toolbar"
        focused={focused}
        chips={chips}
        inputValue={freeText}
        inputRef={inputRef}
        placeholder={placeholder}
        leading={<Search className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />}
        onInputChange={(e) => {
          onInputChange(e);
          resetActiveIndex();
          if (!focused) setFocused(true);
        }}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={(e) => {
          onCompositionEnd(e);
          resetActiveIndex();
        }}
        onFocus={() => {
          setFocused(true);
          setFilterOpen(false);
        }}
        onKeyDown={(e) => {
          if (isImeComposingEvent(e, isComposingRef)) return;
          if (e.key === 'Backspace' && freeText === '' && chips.length > 0) {
            e.preventDefault();
            applyState(chips.slice(0, -1), '', true);
            return;
          }
          if (e.key === 'Escape') {
            closeSearchPanel(false);
            inputRef.current?.blur();
            return;
          }
          if (e.key === 'ArrowDown' && suggestions.length > 0) {
            e.preventDefault();
            moveActiveIndex(1);
            return;
          }
          if (e.key === 'ArrowUp' && suggestions.length > 0) {
            e.preventDefault();
            moveActiveIndex(-1);
            return;
          }
          if (e.key === 'Enter') {
            if (activeIdx >= 0 && suggestions[activeIdx]) {
              e.preventDefault();
              const target = suggestions[activeIdx];
              applyTagSelection(target.namespace, target.text);
            } else {
              closeSearchPanel(true);
              inputRef.current?.blur();
            }
          }
        }}
        onRemoveChip={handleRemoveChip}
        trailing={
          <>
            {hasQuery && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  applyState([], '', true);
                  resetActiveIndex();
                  setExcludeNext(false);
                  inputRef.current?.focus();
                }}
                className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
                aria-label={t('search.clear')}
              >
                <X className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                closeSearchPanel(true);
                setFilterOpen((o) => !o);
              }}
              className={`relative rounded-full p-2 transition ${
                filterOpen || activeFiltersCount > 0
                  ? 'bg-[var(--surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--fg-muted)] hover:bg-[var(--surface-3)] hover:text-[var(--fg)]'
              }`}
              title={t('search.filter')}
              aria-label={t('search.filter')}
            >
              <Filter className="h-4 w-4" />
              {activeFiltersCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-bold text-white">
                  {activeFiltersCount}
                </span>
              )}
            </button>
          </>
        }
      />

      {focused && (
        <SearchDropdownPanel
          isTyping={activeToken.isTyping}
          token={activeToken.token}
          excludeNext={excludeNext}
          onToggleExclude={() => setExcludeNext((v) => !v)}
          suggestions={suggestions}
          activeIdx={activeIdx}
          appliedKeys={appliedKeys}
          visibleHistory={visibleHistory}
          popularTags={popularTags}
          onSelectTag={(ns, text) => applyTagSelection(ns, text)}
          onSelectHistory={applyHistoryItem}
          onClose={() => {
            closeSearchPanel(true);
            inputRef.current?.blur();
          }}
        />
      )}

      {filterOpen && (
        <SearchFilterPanel
          state={state}
          onChange={onChange}
          hideFavoriteFilter={hideFavoriteFilter}
        />
      )}
    </div>
  );
}
