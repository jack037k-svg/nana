import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  BookOpen,
  ChevronDown,
  Download,
  Hash,
  Image as ImageIcon,
  Pencil,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive } from '@/api/types';
import { ArchiveThumbnail } from '@/components/ArchiveThumbnail';
import { ModalSheet } from '@/components/ModalSheet';
import { TagChip } from '@/components/TagChip';
import { useOpenArchive } from '@/hooks/useOpenArchive';
import { useI18n } from '@/i18n';
import { formatBytes, formatTimestamp, getProgressPercent } from '@/lib/format';
import { formatTagQuery, tagSourceLabelKey } from '@/lib/tags';
import { queryKeys } from '@/queries/keys';
import { useDeleteArchiveMutation, useToggleFavoriteMutation } from '@/queries/mutations';
import { recordTagInteraction } from '@/stores/frequentTags';
import { ArchiveMetadataEditor } from './ArchiveMetadataEditor';
import { ArchiveRulesPanel } from './ArchiveRulesPanel';
import { ArchiveThumbnailPicker } from './ArchiveThumbnailPicker';

interface ArchiveDetailSheetProps {
  archive: Archive | null;
  onClose: () => void;
}

export function ArchiveDetailSheet({ archive, onClose }: ArchiveDetailSheetProps) {
  const navigate = useNavigate();
  const openArchive = useOpenArchive();
  const { locale, t, formatCount } = useI18n();
  const deleteArchive = useDeleteArchiveMutation();

  const [editing, setEditing] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showThumbPicker, setShowThumbPicker] = useState(false);
  const [hiddenExpanded, setHiddenExpanded] = useState(false);
  const [showAllHiddenTags, setShowAllHiddenTags] = useState(false);

  const archiveId = archive?.id ?? '';

  const { data: freshArchive } = useQuery({
    queryKey: queryKeys.archiveDetail(archiveId),
    queryFn: () => api.getArchive(archiveId),
    enabled: Boolean(archiveId),
    initialData: archive ?? undefined,
  });

  const item = freshArchive ?? archive;

  const toggleFavorite = useToggleFavoriteMutation();

  useEffect(() => {
    if (item) {
      setEditing(false);
      setShowRules(false);
      setShowThumbPicker(false);
      setHiddenExpanded(false);
      setShowAllHiddenTags(false);
    }
  }, [item?.id]);

  if (!item) return null;

  const pct = getProgressPercent(item);
  const isFavorite = item.isFavorite;
  const hiddenTags = item.hiddenTags ?? [];
  const shownHiddenTags = showAllHiddenTags ? hiddenTags : hiddenTags.slice(0, 10);

  const handleDelete = () => {
    if (!window.confirm(t('detail.deleteConfirm', { title: item.title }))) return;
    deleteArchive.mutate(item.id, { onSuccess: onClose });
  };

  return (
    <ModalSheet
      open={Boolean(item)}
      onClose={onClose}
      title={item.title}
      maxWidthClass="max-w-xl"
      bodyClassName="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5"
      footer={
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
              disabled={toggleFavorite.isPending}
              onClick={() => toggleFavorite.mutate({ archiveId: item.id, favorite: !isFavorite })}
              className="rounded-full bg-[var(--surface-2)] p-2.5 hover:bg-[var(--surface-3)] disabled:opacity-50"
              title={t('archive.favorite')}
              aria-label={t('archive.favorite')}
            >
              <Star className={`h-5 w-5 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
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
              onClick={() => setShowRules((v) => !v)}
              className={`rounded-full p-2.5 ${
                showRules ? 'bg-[var(--accent)] text-white' : 'bg-[var(--surface-2)] hover:bg-[var(--surface-3)]'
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
      }
    >
      {/* Top hero card */}
      <div className="flex gap-4">
        <ArchiveThumbnail
          id={item.id}
          title={item.title}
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
                openArchive(item);
              }}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:brightness-110"
            >
              <BookOpen className="h-4 w-4" />
              {item.progress > 0 ? t('detail.continueReading') : t('detail.read')}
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
            <Hash className="h-3.5 w-3.5" /> {t('detail.tagsHeading', { count: item.tags.length })}
          </div>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold hover:bg-[var(--surface-3)]"
          >
            <Pencil className="h-3 w-3" /> {editing ? t('common.cancel') : t('common.edit')}
          </button>
        </div>

        {editing ? (
          <ArchiveMetadataEditor
            key={item.id}
            archive={item}
            onSaved={() => setEditing(false)}
          />
        ) : item.tags.length === 0 ? (
          <p className="text-xs text-[var(--fg-muted)]">{t('detail.noTags')}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {item.tags.map((tag) => (
              <TagChip
                key={tag.raw}
                namespace={tag.namespace}
                text={tag.text}
                source={tag.source}
                sourceLabel={(() => {
                  const sourceKey = tagSourceLabelKey(tag.source);
                  return sourceKey ? t(sourceKey) : undefined;
                })()}
                onClick={() => {
                  recordTagInteraction(tag.namespace, tag.text);
                  onClose();
                  navigate(`/?q=${encodeURIComponent(formatTagQuery(tag.namespace, tag.text))}`);
                }}
              />
            ))}
          </div>
        )}
      </div>

      {hiddenTags.length > 0 && (
        <div className="rounded-2xl bg-[var(--surface)] p-4">
          <button
            type="button"
            onClick={() => setHiddenExpanded((v) => !v)}
            aria-expanded={hiddenExpanded}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--fg-muted)]">
              <Hash className="h-3.5 w-3.5" /> {t('detail.hiddenTagsHeading', { count: hiddenTags.length })}
            </span>
            <ChevronDown className={`h-4 w-4 text-[var(--fg-muted)] transition-transform ${hiddenExpanded ? 'rotate-180' : ''}`} />
          </button>
          {hiddenExpanded && (
            <div className="mt-3">
              <div className="flex flex-wrap gap-1.5">
                {shownHiddenTags.map((tag) => (
                  <TagChip
                    key={tag.raw}
                    namespace={tag.namespace}
                    text={tag.text}
                    source={tag.source}
                    sourceLabel={(() => {
                      const sourceKey = tagSourceLabelKey(tag.source);
                      return sourceKey ? t(sourceKey) : undefined;
                    })()}
                    disabled={editing}
                    onClick={() => {
                      recordTagInteraction(tag.namespace, tag.text);
                      onClose();
                      navigate(`/?q=${encodeURIComponent(formatTagQuery(tag.namespace, tag.text))}&includeHidden=1`);
                    }}
                  />
                ))}
              </div>
              {!showAllHiddenTags && hiddenTags.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllHiddenTags(true)}
                  className="mt-2.5 text-xs font-semibold text-[var(--accent)] hover:underline"
                >
                  {t('tags.showMoreRemaining', { count: formatCount('item', hiddenTags.length - 10) })}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showRules && <ArchiveRulesPanel key={item.id} archive={item} />}

      {showThumbPicker && (
        <ArchiveThumbnailPicker
          archiveId={item.id}
          pageCount={item.pageCount}
          onUpdated={() => setShowThumbPicker(false)}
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
    </ModalSheet>
  );
}
