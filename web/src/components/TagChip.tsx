import type React from 'react';
import { Check } from 'lucide-react';
import { formatTagDisplayText } from '@/lib/tags';

const KNOWN_NAMESPACES = new Set([
  'artist',
  'group',
  'parody',
  'series',
  'character',
  'language',
  'female',
  'male',
]);

export function getNamespaceColorClass(namespace: string | null | undefined): string {
  const ns = (namespace ?? '').trim().toLowerCase();
  if (ns === 'date_added' || ns === 'timestamp') return 'tag-ns-date';
  if (KNOWN_NAMESPACES.has(ns)) return `tag-ns-${ns}`;
  return 'tag-ns-other';
}

function renderHighlighted(text: string, needle?: string): React.ReactNode {
  const cleanNeedle = needle?.trim();
  if (!cleanNeedle) return text;
  const idx = text.toLowerCase().indexOf(cleanNeedle.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-[var(--accent-soft)] px-0.5 font-bold text-[var(--fg)]">
        {text.slice(idx, idx + cleanNeedle.length)}
      </mark>
      {text.slice(idx + cleanNeedle.length)}
    </>
  );
}

export interface TagChipProps {
  namespace?: string | null;
  text: string;
  count?: number;
  /** Small origin badge label (e.g. auto/manual/tagger); omitted by default. */
  sourceBadge?: string;
  highlight?: string;
  selected?: boolean;
  active?: boolean;
  title?: string;
  onClick?: () => void;
  onMouseDown?: React.MouseEventHandler<HTMLButtonElement>;
  className?: string;
}

export function TagChip({
  namespace,
  text,
  count,
  sourceBadge,
  highlight,
  selected = false,
  active = false,
  title,
  onClick,
  onMouseDown,
  className = '',
}: TagChipProps) {
  const cleanNs = (namespace ?? '').trim();
  const displayText = formatTagDisplayText(cleanNs || null, text);
  const nsClass = getNamespaceColorClass(cleanNs);

  return (
    <button
      type="button"
      onMouseDown={onMouseDown}
      onClick={onClick}
      title={title ?? (cleanNs ? `${cleanNs}:${displayText}` : displayText)}
      className={`tag-chip ${nsClass} ${selected ? 'is-selected' : ''} ${active ? 'is-active' : ''} inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-xs focus:outline-none ${className}`}
    >
      <span className="tag-chip-dot h-1.5 w-1.5 shrink-0 rounded-full" />
      <span className="inline-flex min-w-0 items-center gap-0.5 leading-snug">
        {selected && <Check className="tag-chip-ns mr-0.5 h-3 w-3 shrink-0 stroke-[2.75]" />}
        {cleanNs && (
          <span className="tag-chip-ns shrink-0 font-semibold">
            {renderHighlighted(cleanNs, highlight)}:
          </span>
        )}
        <span className="truncate font-medium text-[var(--fg)]">
          {renderHighlighted(displayText, highlight)}
        </span>
      </span>
      {sourceBadge && (
        <span className="tag-chip-count ml-0.5 flex-none rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none">
          {sourceBadge}
        </span>
      )}
      {typeof count === 'number' && count > 0 && (
        <span className="tag-chip-count ml-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none">
          {count}
        </span>
      )}
    </button>
  );
}
