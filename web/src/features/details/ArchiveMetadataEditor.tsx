import { useState } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import type { Archive } from '@/api/types';
import { SegmentedControl } from '@/components/SegmentedControl';
import { useI18n } from '@/i18n';
import { normalizeTagKey, parseTagsString, serializeTags, toTagDrafts, type TagDraft } from '@/lib/tags';
import { useUpdateArchiveMutation } from '@/queries/mutations';
import { TagChipEditor } from './TagChipEditor';

interface ArchiveMetadataEditorProps {
  archive: Archive;
  onSaved: () => void;
  onCancel?: () => void;
}

export function ArchiveMetadataEditor({ archive, onSaved, onCancel }: ArchiveMetadataEditorProps) {
  const { t, formatCount } = useI18n();
  const updateArchive = useUpdateArchiveMutation();

  const [titleInput, setTitleInput] = useState(archive.title);
  const [tagsInput, setTagsInput] = useState(archive.tagsRaw);
  const [summaryInput, setSummaryInput] = useState(archive.summary);
  const [tagEditMode, setTagEditMode] = useState<'chip' | 'text'>('chip');
  const [draftTags, setDraftTags] = useState<TagDraft[]>(() => toTagDrafts(archive.tags));

  const handleSwitchTagEditMode = (next: 'chip' | 'text') => {
    if (next === tagEditMode) return;
    if (next === 'text') {
      setTagsInput(serializeTags(draftTags));
    } else {
      const sourceByKey = new Map<string, TagDraft['source']>();
      for (const tag of draftTags) {
        if (tag.source) {
          sourceByKey.set(normalizeTagKey(tag.namespace, tag.text), tag.source);
        }
      }
      const parsed = parseTagsString(tagsInput).map((tag) => {
        const preservedSource = sourceByKey.get(normalizeTagKey(tag.namespace, tag.text));
        return preservedSource ? { ...tag, source: preservedSource } : tag;
      });
      setDraftTags(parsed);
    }
    setTagEditMode(next);
  };

  const handleSaveMeta = () => {
    updateArchive.mutate(
      {
        id: archive.id,
        body: {
          title: titleInput,
          tags: tagEditMode === 'chip' ? serializeTags(draftTags) : tagsInput,
          summary: summaryInput,
        },
      },
      { onSuccess: onSaved }
    );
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
          <SegmentedControl
            size="xs"
            ariaLabel={t('meta.tagEditModeAria')}
            value={tagEditMode}
            onChange={handleSwitchTagEditMode}
            options={[
              { value: 'chip', label: t('meta.editByChips') },
              { value: 'text', label: t('meta.editByText') },
            ]}
          />
        </div>
        {tagEditMode === 'chip' ? (
          <TagChipEditor value={draftTags} onChange={setDraftTags} />
        ) : (
          <>
            <textarea
              rows={3}
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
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
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            disabled={updateArchive.isPending}
            onClick={onCancel}
            className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-3)] disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
        )}
        <button
          type="button"
          disabled={updateArchive.isPending}
          onClick={handleSaveMeta}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {updateArchive.isPending ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
          {t('common.save')}
        </button>
      </div>
    </div>
  );
}
