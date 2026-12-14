import { useState } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import { api } from '@/api/client';
import type { Archive } from '@/api/types';
import { useI18n } from '@/i18n';
import { parseTagsString, serializeTags, toTagDrafts, type TagDraft } from '@/lib/tags';
import { useJobs } from '@/stores/jobs';
import { TagChipEditor } from './TagChipEditor';

interface ArchiveMetadataEditorProps {
  archive: Archive;
  onSaved: () => Promise<void>;
  onTagCountChange?: (count: number) => void;
}

export function ArchiveMetadataEditor({ archive, onSaved, onTagCountChange }: ArchiveMetadataEditorProps) {
  const { notify } = useJobs();
  const { t, formatCount, translateError } = useI18n();
  const [titleInput, setTitleInput] = useState(archive.title);
  const [tagsInput, setTagsInput] = useState(archive.tagsRaw);
  const [summaryInput, setSummaryInput] = useState(archive.summary);
  const [tagEditMode, setTagEditMode] = useState<'chip' | 'text'>('chip');
  const [draftTags, setDraftTags] = useState<TagDraft[]>(() => toTagDrafts(archive.tags));
  const [saving, setSaving] = useState(false);

  const handleSwitchTagEditMode = (next: 'chip' | 'text') => {
    if (next === tagEditMode) return;
    if (next === 'text') {
      const serialized = serializeTags(draftTags);
      setTagsInput(serialized);
      onTagCountChange?.(parseTagsString(serialized).length);
    } else {
      const parsed = parseTagsString(tagsInput);
      setDraftTags(parsed);
      onTagCountChange?.(parsed.length);
    }
    setTagEditMode(next);
  };

  const handleSaveMeta = async () => {
    setSaving(true);
    try {
      await api.updateArchive(archive.id, {
        title: titleInput,
        tags: tagEditMode === 'chip' ? serializeTags(draftTags) : tagsInput,
        summary: summaryInput,
      });
      await onSaved();
      notify(t('meta.updated'), 'success');
    } catch (err) {
      notify(translateError(err, 'meta.updateFailed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--fg-muted)]">{t('meta.title')}</label>
        <input
          type="text"
          value={titleInput}
          onChange={(e) => setTitleInput(e.target.value)}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base focus:border-[var(--accent)] focus:outline-none sm:text-sm"
        />
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-[var(--fg-muted)]">{t('meta.tags')}</label>
          <span
            className="inline-flex rounded-full bg-[var(--surface-2)] p-0.5"
            role="tablist"
            aria-label={t('meta.tagEditModeAria')}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tagEditMode === 'chip'}
              onClick={() => handleSwitchTagEditMode('chip')}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                tagEditMode === 'chip' ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {t('meta.editByChips')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tagEditMode === 'text'}
              onClick={() => handleSwitchTagEditMode('text')}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                tagEditMode === 'text' ? 'bg-[var(--accent)] text-white' : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              {t('meta.editByText')}
            </button>
          </span>
        </div>
        {tagEditMode === 'chip' ? (
          <TagChipEditor
            value={draftTags}
            onChange={(next) => {
              setDraftTags(next);
              onTagCountChange?.(next.length);
            }}
          />
        ) : (
          <>
            <textarea
              rows={3}
              value={tagsInput}
              onChange={(e) => {
                setTagsInput(e.target.value);
                onTagCountChange?.(parseTagsString(e.target.value).length);
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              aria-label={t('meta.tagsCsvAria')}
            />
            <p className="mt-1 text-[11px] text-[var(--fg-muted)]">
              {t('meta.parsedCountHint', { count: formatCount('item', parseTagsString(tagsInput).length) })}
            </p>
          </>
        )}
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-[var(--fg-muted)]">{t('meta.summary')}</label>
        <textarea
          rows={2}
          value={summaryInput}
          onChange={(e) => setSummaryInput(e.target.value)}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base focus:border-[var(--accent)] focus:outline-none sm:text-sm"
        />
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveMeta()}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {saving ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          {t('common.save')}
        </button>
      </div>
    </div>
  );
}
