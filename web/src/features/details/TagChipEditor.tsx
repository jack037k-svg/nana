import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { TagStat } from '@/api/types';
import { TagChip } from '@/components/TagChip';
import { isImeComposingEvent } from '@/hooks/useImeSyncedInput';
import { useOutsideClick } from '@/hooks/useOutsideClick';
import { useTagSuggestions } from '@/hooks/useTagSuggestions';
import { useI18n } from '@/i18n';
import {
  formatTagDisplayText,
  normalizeTagKey,
  parseSingleTagInput,
  tagSourceLabelKey,
  type TagDraft,
} from '@/lib/tags';
import { recordTagInteraction } from '@/stores/frequentTags';

interface TagChipEditorProps {
  value: TagDraft[];
  onChange: (tags: TagDraft[]) => void;
}

function tagLabel(t: TagDraft): string {
  return t.namespace ? `${t.namespace}:${t.text}` : t.text;
}

export function TagChipEditor({ value, onChange }: TagChipEditorProps) {
  const { t, formatCount } = useI18n();
  const [input, setInput] = useState('');
  const [panelOpen, setPanelOpen] = useState(false);
  const [warn, setWarn] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editValue, setEditValue] = useState('');
  const [lastRemoved, setLastRemoved] = useState<{ tag: TagDraft; index: number } | null>(null);
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const addInputComposingRef = useRef(false);
  const editInputComposingRef = useRef(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const token = input.trim().toLowerCase();
  const typing = token.length > 0;

  const {
    statsLoading,
    candidates,
    popularTags,
    activeIdx,
    moveActiveIndex,
    resetActiveIndex,
  } = useTagSuggestions({
    enabled: panelOpen || typing,
    token,
    isTyping: typing,
  });

  const appliedKeys = useMemo(
    () => new Set(value.map((t) => normalizeTagKey(t.namespace, t.text))),
    [value]
  );

  // Highlight needle for TagChip: strip a leading `ns:` so the body text matches.
  const highlightNeedle = useMemo(() => {
    const parsed = parseSingleTagInput(token);
    return parsed.namespace ? parsed.text : token;
  }, [token]);

  useOutsideClick(
    containerRef,
    () => {
      setPanelOpen(false);
      resetActiveIndex();
    },
    panelOpen
  );

  useEffect(
    () => () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    },
    []
  );

  const flashHighlight = (tag: TagDraft) => {
    setHighlightKey(normalizeTagKey(tag.namespace, tag.text));
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightKey(null), 1500);
  };

  const commitAdded = (next: TagDraft[], added: TagDraft) => {
    onChange(next);
    flashHighlight(added);
  };

  const removeAt = (index: number) => {
    const tag = value[index];
    if (!tag) return;
    setLastRemoved({ tag, index });
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setLastRemoved(null), 5000);
    onChange(value.filter((_, i) => i !== index));
    if (editingIndex === index) setEditingIndex(null);
    else if (editingIndex !== null && index < editingIndex) setEditingIndex(editingIndex - 1);
  };

  const undoRemove = () => {
    if (!lastRemoved) return;
    const next = [...value];
    next.splice(Math.min(lastRemoved.index, next.length), 0, lastRemoved.tag);
    setLastRemoved(null);
    flashHighlight(lastRemoved.tag);
    onChange(next);
  };

  const toggleCandidate = (stat: Pick<TagStat, 'namespace' | 'text'>) => {
    const ns = (stat.namespace ?? '').trim();
    const key = normalizeTagKey(ns, stat.text);
    const idx = value.findIndex((t) => normalizeTagKey(t.namespace, t.text) === key);
    if (idx >= 0) {
      removeAt(idx);
    } else {
      recordTagInteraction(ns || null, stat.text);
      commitAdded([...value, { namespace: ns, text: stat.text }], { namespace: ns, text: stat.text });
    }
    setWarn('');
    setInput('');
    resetActiveIndex();
    inputRef.current?.focus();
  };

  const addTyped = () => {
    const parsed = parseSingleTagInput(input);
    if (!parsed.text) return;
    if (appliedKeys.has(normalizeTagKey(parsed.namespace, parsed.text))) {
      setWarn(t('tagEditor.duplicateWarn', { tag: tagLabel(parsed) }));
      return;
    }
    setWarn('');
    commitAdded([...value, parsed], parsed);
    setInput('');
    resetActiveIndex();
    inputRef.current?.focus();
  };

  const startInlineEdit = (index: number) => {
    const t = value[index];
    if (!t) return;
    setEditingIndex(index);
    setEditValue(tagLabel(t));
  };

  const commitInlineEdit = () => {
    if (editingIndex === null) return;
    const current = value[editingIndex];
    const raw = editValue.trim();
    setEditingIndex(null);
    if (!current || !raw) return;
    const parsed = parseSingleTagInput(raw);
    const next: TagDraft = parsed;
    if (!next.text) return;
    const nextKey = normalizeTagKey(next.namespace, next.text);
    if (value.some((t, i) => i !== editingIndex && normalizeTagKey(t.namespace, t.text) === nextKey)) {
      setWarn(t('tagEditor.duplicateWarn', { tag: tagLabel(next) }));
      return;
    }
    setWarn('');
    const copy = [...value];
    copy[editingIndex] = next;
    onChange(copy);
  };

  const renderCandidateChip = (
    stat: TagStat | { namespace: string; text: string; count?: number },
    opts: { active?: boolean }
  ) => {
    const key = normalizeTagKey(stat.namespace, stat.text);
    return (
      <TagChip
        key={`${stat.namespace ?? ''}:${stat.text}`}
        namespace={stat.namespace || null}
        text={stat.text}
        count={stat.count}
        highlight={highlightNeedle}
        selected={appliedKeys.has(key)}
        active={opts.active}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => toggleCandidate(stat)}
      />
    );
  };

  const hasText = input.trim().length > 0;

  return (
    <div ref={containerRef} className="relative">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2.5">
        {value.length === 0 ? (
          <p className="px-1 py-0.5 text-xs text-[var(--fg-muted)]">{t('tagEditor.emptyHint')}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {value.map((tag, i) => {
              const key = normalizeTagKey(tag.namespace, tag.text);
              const display = formatTagDisplayText(tag.namespace || null, tag.text);
              const label = tagLabel(tag);
              return (
                <span
                  key={`${key}-${i}`}
                  className={`inline-flex max-w-full items-center gap-0.5 rounded-full bg-[var(--surface-2)] py-1 pl-2.5 pr-1 text-xs ${
                    highlightKey === key ? 'ring-2 ring-emerald-400/70' : ''
                  }`}
                >
                  {editingIndex === i ? (
                    <input
                      type="text"
                      autoFocus
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      onCompositionStart={() => {
                        editInputComposingRef.current = true;
                      }}
                      onCompositionEnd={() => {
                        editInputComposingRef.current = false;
                      }}
                      onKeyDown={(e) => {
                        if (isImeComposingEvent(e, editInputComposingRef)) {
                          e.stopPropagation();
                          return;
                        }
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitInlineEdit();
                        } else if (e.key === 'Escape') {
                          setEditingIndex(null);
                        }
                        e.stopPropagation();
                      }}
                      onBlur={commitInlineEdit}
                      style={{ width: `${Math.min(36, Math.max(10, editValue.length + 2))}ch` }}
                      className="rounded-full border border-[var(--accent)] bg-[var(--bg)] px-2 py-0.5 text-xs focus:outline-none"
                      aria-label={t('tagEditor.editTagAria')}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startInlineEdit(i)}
                        title={t('tagEditor.tapToEdit', { label })}
                        className="inline-flex min-w-0 items-center"
                      >
                        {tag.namespace && (
                          <span className="mr-0.5 shrink-0 font-semibold text-[var(--accent)]">{tag.namespace}:</span>
                        )}
                        <span className="font-medium">{display}</span>
                        {(() => {
                          const sourceKey = tagSourceLabelKey(tag.source);
                          return sourceKey ? (
                            <span className="ml-1 flex-none rounded-full bg-[var(--surface-3)] px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none text-[var(--fg-muted)]">
                              {t(sourceKey)}
                            </span>
                          ) : null;
                        })()}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeAt(i)}
                        aria-label={t('tagEditor.removeTagAria', { label })}
                        className="rounded-full p-1 text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {lastRemoved && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs">
          <span className="min-w-0 truncate">{t('tagEditor.removedNotice', { tag: tagLabel(lastRemoved.tag) })}</span>
          <button
            type="button"
            onClick={undoRemove}
            className="flex-none font-bold text-[var(--accent)] hover:underline"
          >
            {t('common.undo')}
          </button>
        </div>
      )}

      <div
        className={`mt-2.5 flex items-center gap-1 rounded-full bg-[var(--surface-2)] p-1.5 pl-4 transition ${
          panelOpen ? 'ring-2 ring-[var(--accent)]/45' : ''
        }`}
      >
        <Search className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            resetActiveIndex();
            setWarn('');
            if (!panelOpen) setPanelOpen(true);
          }}
          onFocus={() => setPanelOpen(true)}
          onCompositionStart={() => {
            addInputComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            addInputComposingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (isImeComposingEvent(e, addInputComposingRef)) {
              e.stopPropagation();
              return;
            }
            if (e.key === 'Escape') {
              if (panelOpen) {
                e.stopPropagation();
              }
              setPanelOpen(false);
              resetActiveIndex();
              inputRef.current?.blur();
              return;
            }
            if (e.key === 'ArrowDown' && candidates.length > 0) {
              e.preventDefault();
              moveActiveIndex(1);
              return;
            }
            if (e.key === 'ArrowUp' && candidates.length > 0) {
              e.preventDefault();
              moveActiveIndex(-1);
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (activeIdx >= 0 && candidates[activeIdx]) {
                toggleCandidate(candidates[activeIdx]);
              } else {
                addTyped();
              }
            }
          }}
          placeholder={t('tagEditor.placeholder')}
          aria-label={t('tagEditor.inputAria')}
          className="min-w-0 flex-1 bg-transparent px-2 py-1 text-base text-[var(--fg)] placeholder:text-[var(--fg-muted)] focus:outline-none sm:py-1.5 sm:text-sm"
        />
        {input && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setInput('');
              resetActiveIndex();
              inputRef.current?.focus();
            }}
            className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-3)] hover:text-[var(--fg)]"
            aria-label={t('tagEditor.clearInput')}
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          disabled={!hasText}
          onClick={addTyped}
          className={`flex-none rounded-full px-3 py-1.5 text-xs font-bold transition disabled:opacity-50 ${
            hasText
              ? 'bg-[var(--accent)] text-white hover:brightness-110'
              : 'bg-[var(--surface)] text-[var(--fg-muted)]'
          }`}
        >
          {t('tagEditor.addButton')}
        </button>
      </div>

      {warn && (
        <p role="alert" className="mt-1.5 px-1 text-xs text-rose-400">
          {warn}
        </p>
      )}

      {panelOpen && (
        <div className="mt-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl">
          <div className="max-h-[min(65vh,460px)] divide-y divide-[var(--border)] overflow-y-auto">
            {typing && (
              <div className="p-3.5 sm:p-4">
                <div className="mb-2.5 flex items-center gap-2">
                  <span className="text-xs font-bold text-[var(--fg)]">{t('search.tagSuggestions')}</span>
                  <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--fg-muted)]">
                    {formatCount('item', candidates.length)}
                  </span>
                </div>
                {statsLoading ? (
                  <p className="text-xs text-[var(--fg-muted)]">{t('tagEditor.loadingCandidates')}</p>
                ) : candidates.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {candidates.map((s, idx) => renderCandidateChip(s, { active: activeIdx === idx }))}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--fg-muted)]">
                    {t('tagEditor.noCandidates', { input: input.trim() })}
                  </p>
                )}
              </div>
            )}

            {popularTags.length > 0 && (
              <div className={`space-y-2 p-3.5 sm:p-4 ${typing ? 'bg-[var(--bg)]/45' : ''}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--fg-muted)]">{t('search.popularTags')}</span>
                  <span className="text-[11px] text-[var(--fg-muted)]">{t('search.popularTagsHint')}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {popularTags.map((s) => renderCandidateChip(s, {}))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
