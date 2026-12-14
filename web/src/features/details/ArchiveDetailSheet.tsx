import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  BookOpen,
  Download,
  FolderPlus,
  Hash,
  Image as ImageIcon,
  Pencil,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive } from '@/api/types';
import { ArchiveThumbnail } from '@/components/ArchiveThumbnail';
import { useI18n } from '@/i18n';
import { formatBytes, formatTimestamp, getProgressPercent } from '@/lib/format';
import { formatTagDisplayText, formatTagQuery } from '@/lib/tags';
import { invalidateArchiveMutations, queryKeys } from '@/queries/keys';
import { useBookmarkToggle } from '@/queries/library';
import { recordTagInteraction } from '@/stores/frequentTags';
import { useJobs } from '@/stores/jobs';
import { ArchiveCollectionsPanel } from './ArchiveCollectionsPanel';
import { ArchiveMetadataEditor } from './ArchiveMetadataEditor';
import { ArchivePluginPanel } from './ArchivePluginPanel';
import { ArchiveThumbnailPicker } from './ArchiveThumbnailPicker';

interface ArchiveDetailSheetProps {
  archive: Archive | null;
  onClose: () => void;
}

export function ArchiveDetailSheet({ archive, onClose }: ArchiveDetailSheetProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { locale, t, translateError } = useI18n();
  const { notify } = useJobs();

  const [editing, setEditing] = useState(false);
  const [editingTagCount, setEditingTagCount] = useState<number | null>(null);
  const [showCollections, setShowCollections] = useState(false);
  const [showPlugins, setShowPlugins] = useState(false);
  const [showThumbPicker, setShowThumbPicker] = useState(false);

  const archiveId = archive?.id ?? '';

  const { data: freshArchive } = useQuery({
    queryKey: queryKeys.archiveDetail(archiveId),
    queryFn: () => api.getArchive(archiveId),
    enabled: Boolean(archiveId && !archive?.isTankoubon),
    initialData: archive ?? undefined,
  });

  const item = freshArchive ?? archive;

  const { isBookmarked: checkBookmarked, toggleBookmark } = useBookmarkToggle(Boolean(item));

  useEffect(() => {
    if (item) {
      setEditing(false);
      setEditingTagCount(null);
      setShowCollections(false);
      setShowPlugins(false);
      setShowThumbPicker(false);
    }
  }, [item?.id]);

  if (!item) return null;

  const pct = getProgressPercent(item);
  const isBookmarked = checkBookmarked(item.id);

  const invalidateAll = () => invalidateArchiveMutations(queryClient, item.id);

  const handleDelete = async () => {
    if (!window.confirm(t('detail.deleteConfirm', { title: item.title }))) return;
    try {
      await api.deleteArchive(item.id);
      await invalidateAll();
      notify(t('detail.deleted'), 'success');
      onClose();
    } catch (err) {
      notify(translateError(err, 'detail.deleteFailed'), 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="fixed inset-0 bg-[var(--overlay)] backdrop-blur-xs" onClick={onClose} />

      <div className="relative z-10 flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl bg-[var(--bg)] shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
          <h2 className="truncate text-base font-bold">{item.title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
            aria-label={t('common.close')}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* Top hero card */}
          <div className="flex gap-4">
            <ArchiveThumbnail
              id={item.id}
              title={item.title}
              isTankoubon={item.isTankoubon}
              className="aspect-[2/3] w-32 shrink-0 rounded-2xl shadow-md sm:w-36"
            />
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <div className="rounded-2xl bg-[var(--surface)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {item.extension && (
                    <span className="rounded-full bg-[var(--fg)] px-2.5 py-0.5 text-xs font-bold uppercase text-[var(--bg)]">
                      {item.extension}
                    </span>
                  )}
                  <span className="text-xs font-medium text-[var(--fg-muted)]">
                    {t('detail.size')} <strong className="text-[var(--fg)]">{formatBytes(item.size)}</strong>
                  </span>
                </div>
                {item.summary && (
                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[var(--fg-muted)]">{item.summary}</p>
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (item.isTankoubon) {
                      navigate(`/tankoubons/${encodeURIComponent(item.id)}`);
                    } else {
                      navigate(`/read/${encodeURIComponent(item.id)}`);
                    }
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:brightness-110"
                >
                  <BookOpen className="h-4 w-4" />
                  {item.progress > 0 ? t('detail.continueReading') : t('detail.read')}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCollections((v) => !v)}
                  className={`rounded-2xl px-3 py-2.5 transition ${
                    showCollections
                      ? 'bg-[var(--fg)] text-[var(--bg)]'
                      : 'bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]'
                  }`}
                  title={t('detail.manageCollections')}
                  aria-label={t('detail.manageCollections')}
                >
                  <FolderPlus className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Reading progress card */}
          <div className="rounded-2xl bg-[var(--surface)] p-4">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <span className="text-2xl font-bold">{item.progress}</span>
                <span className="text-sm text-[var(--fg-muted)]">
                  {t('detail.pagesTotal', { total: item.pageCount || '?' })}
                </span>
              </div>
              <div className="text-right text-xs text-[var(--fg-muted)]">
                <div>{t('detail.lastRead')}</div>
                <div className="font-medium text-[var(--fg)]">{formatTimestamp(item.lastReadTime, locale)}</div>
              </div>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
              <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>

          {/* Tags pill bar / inline editor */}
          <div className="rounded-2xl bg-[var(--surface)] p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--fg-muted)]">
                <Hash className="h-3.5 w-3.5" />{' '}
                {t('detail.tagsHeading', { count: editing ? (editingTagCount ?? item.tags.length) : item.tags.length })}
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditing((v) => !v);
                  setEditingTagCount(item.tags.length);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--surface-3)]"
              >
                <Pencil className="h-3 w-3" /> {editing ? t('common.cancel') : t('common.edit')}
              </button>
            </div>

            {editing ? (
              <ArchiveMetadataEditor
                key={item.id}
                archive={item}
                onTagCountChange={setEditingTagCount}
                onSaved={async () => {
                  await invalidateAll();
                  setEditing(false);
                }}
              />
            ) : item.tags.length === 0 ? (
              <p className="text-xs text-[var(--fg-muted)]">{t('detail.noTags')}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {item.tags.map((t) => (
                  <button
                    key={t.raw}
                    type="button"
                    onClick={() => {
                      recordTagInteraction(t.namespace, t.text);
                      onClose();
                      navigate(`/?q=${encodeURIComponent(formatTagQuery(t.namespace, t.text))}`);
                    }}
                    className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium transition hover:bg-[var(--accent)] hover:text-white"
                  >
                    {t.namespace && <span className="mr-0.5 opacity-65">{t.namespace}:</span>}
                    {formatTagDisplayText(t.namespace, t.text)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {showCollections && <ArchiveCollectionsPanel archiveId={item.id} onMutated={invalidateAll} />}

          {showPlugins && <ArchivePluginPanel key={item.id} archive={item} onApplied={invalidateAll} />}

          {showThumbPicker && (
            <ArchiveThumbnailPicker
              archiveId={item.id}
              pageCount={item.pageCount}
              onUpdated={async () => {
                await invalidateAll();
                setShowThumbPicker(false);
              }}
            />
          )}

          {/* File details */}
          <div className="space-y-1.5 rounded-2xl bg-[var(--surface)] p-4 text-xs text-[var(--fg-muted)]">
            <div className="flex justify-between gap-2">
              <span>{t('detail.filename')}</span>
              <span className="truncate font-medium text-[var(--fg)]">{item.filename || '—'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>{t('detail.archiveId')}</span>
              <span className="truncate font-mono text-[11px]">{item.id}</span>
            </div>
          </div>
        </div>

        {/* Bottom action bar */}
        <div className="flex items-center justify-between border-t border-[var(--border)] bg-[var(--surface)] px-4 pt-3 pb-safe-3">
          <button
            type="button"
            onClick={() => void handleDelete()}
            className="rounded-full p-2.5 text-rose-500 hover:bg-rose-500/15"
            title={t('detail.deleteArchive')}
            aria-label={t('common.delete')}
          >
            <Trash2 className="h-5 w-5" />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleBookmark(item.id, 'detail.bookmarkMissingPrompt')}
              className="rounded-full bg-[var(--surface-2)] p-2.5 hover:bg-[var(--surface-3)]"
              title={t('archive.favorite')}
              aria-label={t('archive.favorite')}
            >
              <Star className={`h-5 w-5 ${isBookmarked ? 'fill-amber-400 text-amber-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setShowThumbPicker((v) => !v)}
              className="rounded-full bg-[var(--surface-2)] p-2.5 hover:bg-[var(--surface-3)]"
              title={t('detail.changeCover')}
              aria-label={t('detail.changeCoverAria')}
            >
              <ImageIcon className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setShowPlugins((v) => !v)}
              className={`rounded-full p-2.5 ${
                showPlugins ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] hover:bg-[var(--surface-3)]'
              }`}
              title={t('detail.runMetadataPlugin')}
              aria-label={t('detail.runMetadataPluginAria')}
            >
              <Sparkles className="h-5 w-5" />
            </button>
            <a
              href={api.downloadUrl(item.id)}
              download
              className="rounded-full bg-[var(--surface-2)] p-2.5 hover:bg-[var(--surface-3)]"
              title={t('detail.download')}
              aria-label={t('detail.download')}
            >
              <Download className="h-5 w-5" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
