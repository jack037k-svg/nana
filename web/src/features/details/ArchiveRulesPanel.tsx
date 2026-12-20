import { useState } from 'react';
import { LoaderCircle, Sparkles, X } from 'lucide-react';
import { api } from '@/api/client';
import type { Archive, MetadataExtractPreview } from '@/api/types';
import { useI18n } from '@/i18n';
import { mergeUniqueTags, normalizeTagKey, parseTagsString, serializeTags } from '@/lib/tags';
import { useUpdateArchiveMutation } from '@/queries/mutations';
import { useJobActions } from '@/stores/jobs';

interface ArchiveRulesPanelProps {
  archive: Archive;
  onClose?: () => void;
}

export function ArchiveRulesPanel({ archive, onClose }: ArchiveRulesPanelProps) {
  const { notify } = useJobActions();
  const { t, translateError } = useI18n();
  const updateArchive = useUpdateArchiveMutation();
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<MetadataExtractPreview | null>(null);
  const hiddenKeys = new Set(
    (archive.hiddenTags ?? []).map((tag) => normalizeTagKey(tag.namespace, tag.text))
  );
  const previewHiddenCount = preview
    ? parseTagsString(preview.tagsRaw).filter((tag) =>
        hiddenKeys.has(normalizeTagKey(tag.namespace, tag.text))
      ).length
    : 0;

  const handleExtractPreview = async () => {
    setLoading(true);
    try {
      const res = await api.extractArchiveMetadata(archive.id, false);
      setPreview(res);
      notify(t('pluginPanel.extractedPreview'), 'info');
    } catch (err) {
      notify(translateError(err, 'pluginPanel.extractFailed'), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyPreview = () => {
    if (!preview) return;
    const previewTags = parseTagsString(preview.tagsRaw).filter(
      (tag) => !hiddenKeys.has(normalizeTagKey(tag.namespace, tag.text))
    );
    const uniqueTags = serializeTags(mergeUniqueTags(parseTagsString(archive.tagsRaw), previewTags));
    updateArchive.mutate(
      {
        id: archive.id,
        body: {
          title: preview.title || archive.title,
          tags: uniqueTags,
          summary: archive.summary,
        },
        successKey: 'pluginPanel.applied',
        errorKey: 'pluginPanel.applyFailed',
      },
      { onSuccess: () => setPreview(null) }
    );
  };

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--fg-muted)]">
          <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" /> {t('pluginPanel.heading')}
        </h3>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-full p-1 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <p className="break-all font-mono text-[11px] text-[var(--fg-muted)]">{archive.filename}</p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleExtractPreview()}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          {loading && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
          {t('pluginPanel.extractButton')}
        </button>
      </div>
      {preview && (
        <div className="space-y-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 p-3 text-xs">
          <div className="font-bold">{t('pluginPanel.previewHeading')}</div>
          {preview.title && <div>{t('pluginPanel.previewTitle', { title: preview.title })}</div>}
          {preview.tagsRaw ? (
            <>
              <div className="break-all">{t('pluginPanel.previewTags', { tags: preview.tagsRaw })}</div>
              {previewHiddenCount > 0 && (
                <div>{t('pluginPanel.previewHiddenNote', { count: previewHiddenCount })}</div>
              )}
            </>
          ) : (
            <div className="text-[var(--fg-muted)]">{t('pluginPanel.noAutoTags')}</div>
          )}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={updateArchive.isPending}
              onClick={handleApplyPreview}
              className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-white disabled:opacity-50"
            >
              {t('pluginPanel.applyButton')}
            </button>
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs"
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
