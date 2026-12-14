import { useState } from 'react';
import { LoaderCircle, Sparkles } from 'lucide-react';
import { api } from '@/api/client';
import type { Archive, MetadataExtractPreview } from '@/api/types';
import { useI18n } from '@/i18n';
import { useJobs } from '@/stores/jobs';

interface ArchivePluginPanelProps {
  archive: Archive;
  onApplied: () => Promise<void>;
}

export function ArchivePluginPanel({ archive, onApplied }: ArchivePluginPanelProps) {
  const { notify } = useJobs();
  const { t, translateError } = useI18n();
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<MetadataExtractPreview | null>(null);

  const handleExtractPreview = async () => {
    setLoading(true);
    try {
      const res = await api.extractArchiveMetadata(archive.id, false);
      if (res.success === 1 && res.data) {
        setPreview(res.data);
        notify(t('pluginPanel.extractedPreview'), 'info');
      } else {
        notify(translateError(res.error, 'pluginPanel.extractFailed'), 'error');
      }
    } catch (err) {
      notify(translateError(err, 'pluginPanel.extractFailed'), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyPreview = async () => {
    if (!preview) return;
    const mergedTags = [archive.tagsRaw, preview.tagsRaw]
      .filter(Boolean)
      .join(', ')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const uniqueTags = Array.from(new Set(mergedTags)).join(', ');

    try {
      await api.updateArchive(archive.id, {
        title: preview.title || archive.title,
        tags: uniqueTags,
        summary: archive.summary,
      });
      await onApplied();
      setPreview(null);
      notify(t('pluginPanel.applied'), 'success');
    } catch (err) {
      notify(translateError(err, 'pluginPanel.applyFailed'), 'error');
    }
  };

  return (
    <div className="space-y-3 rounded-2xl bg-[var(--surface)] p-4">
      <h3 className="flex items-center gap-1.5 text-xs font-bold text-[var(--fg-muted)]">
        <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" /> {t('pluginPanel.heading')}
      </h3>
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
            <div className="break-all">{t('pluginPanel.previewTags', { tags: preview.tagsRaw })}</div>
          ) : (
            <div className="text-[var(--fg-muted)]">{t('pluginPanel.noAutoTags')}</div>
          )}
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => void handleApplyPreview()}
              className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-white"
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
