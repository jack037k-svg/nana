import type { ChangeEvent, CompositionEvent, KeyboardEvent, ReactNode, RefObject } from 'react';
import { X } from 'lucide-react';
import { getNamespaceColorClass } from '@/components/TagChip';
import { useI18n } from '@/i18n';
import type { SearchTagChip } from '@/lib/searchQuery';
import { formatTagDisplayText } from '@/lib/tags';

interface SearchQueryChipInputProps {
  chips: readonly SearchTagChip[];
  inputValue: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder: string;
  ariaLabel?: string;
  maxLength?: number;
  leading?: ReactNode;
  trailing?: ReactNode;
  focused?: boolean;
  variant?: 'toolbar' | 'field';
  onInputChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: (e: CompositionEvent<HTMLInputElement>) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onRemoveChip: (key: string) => void;
}

export function SearchQueryChipInput({
  chips,
  inputValue,
  inputRef,
  placeholder,
  ariaLabel,
  maxLength,
  leading,
  trailing,
  focused = false,
  variant = 'toolbar',
  onInputChange,
  onCompositionStart,
  onCompositionEnd,
  onFocus,
  onBlur,
  onKeyDown,
  onRemoveChip,
}: SearchQueryChipInputProps) {
  const { t } = useI18n();

  const containerClasses =
    variant === 'toolbar'
      ? `flex items-center gap-1 rounded-[22px] bg-[var(--surface-2)] py-1.5 pl-4 pr-1.5 transition ${
          focused ? 'ring-2 ring-[var(--accent)]/45' : ''
        }`
      : `flex items-center gap-1 rounded-xl border bg-[var(--surface)] px-3 py-1.5 transition ${
          focused ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/20' : 'border-[var(--border)]'
        }`;

  return (
    <div
      className={containerClasses}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          inputRef?.current?.focus();
        }
      }}
    >
      {leading && <div className="flex shrink-0 items-center self-center">{leading}</div>}

      <div
        className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 px-1"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            inputRef?.current?.focus();
          }
        }}
      >
        {chips.map((chip) => {
          const displayText = formatTagDisplayText(chip.namespace, chip.text);
          const nsClass = getNamespaceColorClass(chip.namespace);
          const fullLabel = `${chip.exclude ? '-' : ''}${chip.namespace ? `${chip.namespace}:${displayText}` : displayText}`;

          return (
            <span
              key={chip.key}
              title={fullLabel}
              className={
                chip.exclude
                  ? 'inline-flex max-w-full items-center gap-1 rounded-full border border-rose-500/45 bg-rose-500/12 py-0.5 pl-2.5 pr-1 text-xs text-rose-600 dark:text-rose-300'
                  : `tag-chip ${nsClass} inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 text-xs`
              }
            >
              <span className="inline-flex min-w-0 items-center gap-0.5 leading-snug">
                {chip.exclude && <span className="mr-0.5 shrink-0 font-bold">-</span>}
                {chip.namespace && (
                  <span className={chip.exclude ? 'shrink-0 font-semibold opacity-90' : 'tag-chip-ns shrink-0 font-semibold'}>
                    {chip.namespace}:
                  </span>
                )}
                <span className={chip.exclude ? 'truncate font-medium' : 'truncate font-medium text-[var(--fg)]'}>
                  {displayText}
                </span>
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveChip(chip.key);
                }}
                aria-label={t('search.removeTagAria', { tag: fullLabel })}
                className={
                  chip.exclude
                    ? 'shrink-0 rounded-full p-0.5 text-rose-500/80 transition hover:bg-rose-500/20 hover:text-rose-700 dark:hover:text-rose-200'
                    : 'shrink-0 rounded-full p-0.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-[var(--fg)]'
                }
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}

        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          maxLength={maxLength}
          onChange={onInputChange}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="min-w-[7rem] flex-1 bg-transparent px-1 py-1 text-base text-[var(--fg)] placeholder:text-[var(--fg-muted)] focus:outline-none sm:py-1 sm:text-sm"
        />
      </div>

      {trailing && <div className="flex shrink-0 items-center gap-0.5 self-center">{trailing}</div>}
    </div>
  );
}
