import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Dialog } from '@base-ui/react/dialog';
import { Drawer } from '@base-ui/react/drawer';
import { Menu } from '@base-ui/react/menu';
import {
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  Download,
  Image as ImageIcon,
  MoreHorizontal,
  Pencil,
  PenLine,
  Sparkles,
  Star,
  Trash2,
  WandSparkles,
  Workflow,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Archive, Tag } from '@/api/types';
import { ArchiveThumbnail } from '@/components/ArchiveThumbnail';
import { ConfirmModal } from '@/components/ConfirmModal';
import { TagChip } from '@/components/TagChip';
import { useOpenArchive } from '@/hooks/useOpenArchive';
import { useI18n } from '@/i18n';
import { useIsMdDesktop } from '@/lib/breakpoints';
import {
  formatBytes,
  formatTimestamp,
  getProgressPercent,
  getReadStatus,
  splitArchivePath,
} from '@/lib/format';
import {
  findCreatorTag,
  formatTagQuery,
  partitionTagsForDetail,
  tagSourceLabelKey,
} from '@/lib/tags';
import { queryKeys } from '@/queries/keys';
import { useDeleteArchiveMutation, useToggleFavoriteMutation } from '@/queries/mutations';
import { getCoverPageOverride } from '@/stores/coverOverride';
import { recordTagInteraction } from '@/stores/frequentTags';
import { ArchiveMetadataEditor } from './ArchiveMetadataEditor';
import { ArchiveRulesPanel } from './ArchiveRulesPanel';
import { ArchiveThumbnailPicker } from './ArchiveThumbnailPicker';

interface ArchiveDetailSheetProps {
  archive: Archive | null;
  open?: boolean;
  onClose: () => void;
  onOpenChangeComplete?: (open: boolean) => void;
}

type CopyField = 'path' | 'file' | 'id';

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy for non-HTTPS LAN origins
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ArchiveDetailSheet({
  archive,
  open = true,
  onClose,
  onOpenChangeComplete,
}: ArchiveDetailSheetProps) {
  if (!archive) return null;
  return (
    <ArchiveDetailSheetContent
      key={archive.id}
      archive={archive}
      open={open}
      onClose={onClose}
      onOpenChangeComplete={onOpenChangeComplete}
    />
  );
}

function ArchiveDetailSheetContent({
  archive,
  open,
  onClose,
  onOpenChangeComplete,
}: {
  archive: Archive;
  open: boolean;
  onClose: () => void;
  onOpenChangeComplete?: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const openArchive = useOpenArchive();
  const { locale, t, formatCount } = useI18n();
  const isMdDesktop = useIsMdDesktop();
  const deleteArchive = useDeleteArchiveMutation();
  const toggleFavorite = useToggleFavoriteMutation();

  const [editing, setEditing] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showThumbPicker, setShowThumbPicker] = useState(false);
  const [previewCoverPage, setPreviewCoverPage] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [hiddenExpanded, setHiddenExpanded] = useState(false);
  const [showAllHiddenTags, setShowAllHiddenTags] = useState(false);
  const [copiedField, setCopiedField] = useState<CopyField | null>(null);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const archiveId = archive?.id ?? '';

  const { data: freshArchive } = useQuery({
    queryKey: queryKeys.archiveDetail(archiveId),
    queryFn: () => api.getArchive(archiveId),
    enabled: Boolean(archiveId),
    initialData: archive ?? undefined,
  });

  const item = freshArchive ?? archive;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const tagGroups = useMemo(() => partitionTagsForDetail(item?.tags ?? []), [item?.tags]);
  const hiddenGroups = useMemo(
    () => partitionTagsForDetail(item?.hiddenTags ?? []),
    [item?.hiddenTags]
  );
  const creatorTag = useMemo(() => findCreatorTag(item?.tags ?? []), [item?.tags]);

  const presentSources = useMemo(() => {
    const sources = new Set<string>();
    for (const tag of item?.tags ?? []) {
      const s = (tag.source ?? '').trim().toLowerCase();
      if (s === 'auto' || s === 'manual' || s === 'tagger') sources.add(s);
    }
    return sources;
  }, [item?.tags]);

  if (!item) return null;

  const pct = getProgressPercent(item);
  const readStatus = getReadStatus(item);
  const isFavorite = item.isFavorite;
  const isViewingInReader = location.pathname === `/read/${encodeURIComponent(item.id)}`;
  const { dirPath, basename } = splitArchivePath(item.filename || '');
  const hiddenTags = hiddenGroups.sorted;
  const shortId = item.id.length > 10 ? `${item.id.slice(0, 10)}…` : item.id;

  const ctaLabel = isViewingInReader
    ? t('detail.resumeReading')
    : readStatus === 'completed'
      ? t('detail.readAgain')
      : item.progress > 0
        ? t('detail.continueReading')
        : t('detail.read');

  const handlePrimaryAction = () => {
    onClose();
    if (!isViewingInReader) {
      openArchive(item);
    }
  };

  const handleOpenThumbPicker = () => {
    setConfirmDelete(false);
    setShowThumbPicker(true);
  };

  const handleEditMetadata = () => {
    setEditing(true);
    setShowRules(false);
    setConfirmDelete(false);
  };

  const handleToggleRules = () => {
    setShowRules((v) => !v);
    setEditing(false);
    setConfirmDelete(false);
  };

  const handleRequestDelete = () => {
    setConfirmDelete(true);
  };

  const handleConfirmDelete = () => {
    if (deleteArchive.isPending) return;
    deleteArchive.mutate(item.id, { onSuccess: onClose });
  };

  const handleCopy = (field: CopyField, value: string) => {
    void copyTextSafe(value).then((ok) => {
      if (!ok) return;
      setCopiedField(field);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1500);
    });
  };

  const handleNavigateTag = (namespace: string | null | undefined, text: string, includeHidden = false) => {
    recordTagInteraction(namespace ?? '', text);
    onClose();
    const q = encodeURIComponent(formatTagQuery(namespace, text));
    navigate(`/?q=${q}${includeHidden ? '&includeHidden=1' : ''}`);
  };

  const renderOverflowMenu = (opts: { align: 'start' | 'end'; triggerClassName: string; iconClassName: string }) => (
    <Menu.Root>
      <Menu.Trigger
        aria-label={t('detail.moreActions')}
        title={t('detail.moreActions')}
        className={opts.triggerClassName}
      >
        <MoreHorizontal className={opts.iconClassName} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align={opts.align} sideOffset={8} className="z-[60]">
          <Menu.Popup className="w-56 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl outline-none">
            <Menu.Item
              onClick={handleEditMetadata}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--fg)] outline-none transition data-[highlighted]:bg-[var(--surface-2)]"
            >
              <Pencil className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
              <span>{t('detail.editMetadata')}</span>
            </Menu.Item>
            <Menu.Item
              onClick={handleOpenThumbPicker}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--fg)] outline-none transition data-[highlighted]:bg-[var(--surface-2)]"
            >
              <ImageIcon className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
              <span>{t('detail.changeCover')}</span>
            </Menu.Item>
            <Menu.Item
              onClick={handleToggleRules}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--fg)] outline-none transition data-[highlighted]:bg-[var(--surface-2)]"
            >
              <Sparkles className={`h-4 w-4 shrink-0 ${showRules ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'}`} />
              <span>{t('detail.runMetadataPlugin')}</span>
            </Menu.Item>
            <Menu.LinkItem
              href={api.downloadUrl(item.id)}
              download
              closeOnClick
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--fg)] outline-none transition data-[highlighted]:bg-[var(--surface-2)]"
            >
              <Download className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
              <span>{t('detail.download')}</span>
            </Menu.LinkItem>
            <Menu.Separator className="my-1 border-t border-[var(--border)]" />
            <Menu.Item
              onClick={handleRequestDelete}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-rose-500 outline-none transition data-[highlighted]:bg-rose-500/12"
            >
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>{t('detail.deleteFromLibrary')}</span>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );

  const renderProgressBlock = (compact = false) => (
    <div className={compact ? 'mt-2.5 space-y-1.5' : 'space-y-2'}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="tabular-nums text-[var(--fg-muted)]">
          <strong className={compact ? 'text-sm font-bold text-[var(--fg)]' : 'text-base font-bold text-[var(--fg)]'}>
            {item.progress}
          </strong>{' '}
          {t('detail.pagesTotal', { total: item.pageCount || '?' })}
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-[var(--accent)]">{pct}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
        <div
          className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
        <span>{t('detail.lastRead')}</span>
        <span className="tabular-nums">{formatTimestamp(item.lastReadTime, locale)}</span>
      </div>
    </div>
  );

  const renderCreatorEyebrow = () => {
    if (!creatorTag) return null;
    return (
      <button
        type="button"
        onClick={() => handleNavigateTag(creatorTag.namespace, creatorTag.text)}
        className="mb-1 inline-flex max-w-full items-center text-left text-xs font-semibold text-[var(--accent)] transition hover:underline"
      >
        <span className="truncate">{creatorTag.text}</span>
      </button>
    );
  };

  const renderTagList = (
    groups: ReturnType<typeof partitionTagsForDetail<Tag>>,
    opts: { includeHidden?: boolean; sliceCount?: number; disabled?: boolean } = {}
  ) => {
    const { includeHidden = false, sliceCount, disabled = false } = opts;
    const totalList = sliceCount !== undefined ? groups.sorted.slice(0, sliceCount) : groups.sorted;
    const primary = totalList.filter((tag) => (tag.source ?? '').trim().toLowerCase() !== 'tagger');
    const tagger = totalList.filter((tag) => (tag.source ?? '').trim().toLowerCase() === 'tagger');

    const renderChip = (tag: (typeof totalList)[number]) => {
      const sourceKey = tagSourceLabelKey(tag.source);
      const isTagger = (tag.source ?? '').trim().toLowerCase() === 'tagger';
      return (
        <TagChip
          key={tag.raw}
          namespace={tag.namespace}
          text={tag.text}
          source={tag.source}
          sourceLabel={sourceKey ? t(sourceKey) : undefined}
          omitGeneralNamespace={isTagger}
          disabled={disabled}
          onClick={() => handleNavigateTag(tag.namespace, tag.text, includeHidden)}
        />
      );
    };

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {primary.map(renderChip)}
        {primary.length > 0 && tagger.length > 0 && (
          <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border)]" />
        )}
        {tagger.map(renderChip)}
      </div>
    );
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) return;
    if (showThumbPicker) {
      setShowThumbPicker(false);
      setPreviewCoverPage(null);
      return;
    }
    onClose();
  };

  const renderBodySections = () => (
    <>
      {/* Optional summary */}
      {item.summary.trim() !== '' && (
        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--fg-muted)]">
          {item.summary}
        </p>
      )}

      {/* Inline path rules re-extraction panel */}
      {showRules && (
        <ArchiveRulesPanel key={item.id} archive={item} onClose={() => setShowRules(false)} />
      )}

      {/* Tags section (C-2: auto -> manual -> divider -> tagger) */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-xs font-bold text-[var(--fg-muted)]">
              {t('detail.tagsHeading', { count: item.tags.length })}
            </h3>
            {!editing && presentSources.size > 0 && (
              <div className="flex items-center gap-2 text-[11px] text-[var(--fg-muted)]">
                {presentSources.has('auto') && (
                  <span className="inline-flex items-center gap-1">
                    <Workflow className="h-3 w-3 shrink-0" />
                    <span>{t('tag.source.auto')}</span>
                  </span>
                )}
                {presentSources.has('manual') && (
                  <span className="inline-flex items-center gap-1">
                    <PenLine className="h-3 w-3 shrink-0" />
                    <span>{t('tag.source.manual')}</span>
                  </span>
                )}
                {presentSources.has('tagger') && (
                  <span className="inline-flex items-center gap-1 opacity-80">
                    <WandSparkles className="h-3 w-3 shrink-0" />
                    <span>{t('tag.source.tagger')}</span>
                  </span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-3)]"
          >
            <Pencil className="h-3 w-3" />
            {editing ? t('common.cancel') : t('common.edit')}
          </button>
        </div>

        {editing ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <ArchiveMetadataEditor
              key={item.id}
              archive={item}
              onSaved={() => setEditing(false)}
              onCancel={() => setEditing(false)}
            />
          </div>
        ) : item.tags.length === 0 ? (
          <p className="text-xs text-[var(--fg-muted)]">{t('detail.noTags')}</p>
        ) : (
          renderTagList(tagGroups)
        )}
      </section>

      {/* Hidden tags accordion */}
      {hiddenTags.length > 0 && (
        <section className="border-t border-[var(--border)] pt-3.5">
          <button
            type="button"
            onClick={() => setHiddenExpanded((v) => !v)}
            aria-expanded={hiddenExpanded}
            className="flex w-full items-center justify-between gap-2 text-left text-xs font-bold text-[var(--fg-muted)] transition hover:text-[var(--fg)]"
          >
            <span>{t('detail.hiddenTagsHeading', { count: hiddenTags.length })}</span>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${hiddenExpanded ? 'rotate-180' : ''}`}
            />
          </button>
          {hiddenExpanded && (
            <div className="mt-3">
              {renderTagList(hiddenGroups, {
                includeHidden: true,
                sliceCount: showAllHiddenTags ? undefined : 10,
                disabled: editing,
              })}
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
        </section>
      )}

      {/* Aligned File / Path Spec Table */}
      <section className="border-t border-[var(--border)] pt-3.5">
        <dl className="grid grid-cols-[56px_minmax(0,1fr)] items-start gap-x-3 gap-y-2 text-xs">
          {dirPath !== '' && (
            <>
              <dt className="py-0.5 text-[var(--fg-muted)]">{t('detail.path')}</dt>
              <dd className="min-w-0">
                <button
                  type="button"
                  onClick={() => handleCopy('path', dirPath)}
                  title={copiedField === 'path' ? t('detail.copied') : t('detail.copy')}
                  className="group inline-flex max-w-full items-start gap-1.5 rounded-lg px-1 py-0.5 text-left font-mono text-[11px] leading-snug text-[var(--fg)] transition hover:bg-[var(--surface-2)]"
                >
                  <span className="break-all">{dirPath}</span>
                  {copiedField === 'path' ? (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  ) : (
                    <Copy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)] opacity-60 group-hover:opacity-100" />
                  )}
                </button>
              </dd>
            </>
          )}

          <dt className="py-0.5 text-[var(--fg-muted)]">{t('detail.file')}</dt>
          <dd className="min-w-0">
            {basename || item.filename ? (
              <button
                type="button"
                onClick={() => handleCopy('file', basename || item.filename)}
                title={copiedField === 'file' ? t('detail.copied') : t('detail.copy')}
                className="group inline-flex max-w-full items-start gap-1.5 rounded-lg px-1 py-0.5 text-left font-medium leading-snug text-[var(--fg)] transition hover:bg-[var(--surface-2)]"
              >
                <span className="break-all">{basename || item.filename}</span>
                {copiedField === 'file' ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <Copy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)] opacity-60 group-hover:opacity-100" />
                )}
              </button>
            ) : (
              <span className="px-1 py-0.5 text-[var(--fg-muted)]">—</span>
            )}
          </dd>

          <dt className="py-0.5 text-[var(--fg-muted)]">{t('detail.spec')}</dt>
          <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 py-0.5">
            <span className="font-medium tabular-nums text-[var(--fg)]">
              {item.extension ? `${item.extension.toUpperCase()} · ` : ''}
              {formatBytes(item.size)}
            </span>
            <button
              type="button"
              onClick={() => handleCopy('id', item.id)}
              title={copiedField === 'id' ? t('detail.copied') : `${t('detail.archiveId')}: ${item.id}`}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[11px] leading-none text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
            >
              <span>ID: {shortId}</span>
              {copiedField === 'id' ? (
                <Check className="h-3 w-3 shrink-0 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3 shrink-0 opacity-70" />
              )}
            </button>
          </dd>
        </dl>
      </section>
    </>
  );

  const thumbPickerNode = (
    <ArchiveThumbnailPicker
      open={showThumbPicker}
      archiveId={item.id}
      initialPage={getCoverPageOverride(item.id) ?? 1}
      onPreviewPageChange={setPreviewCoverPage}
      onUpdated={() => {
        setShowThumbPicker(false);
        setPreviewCoverPage(null);
      }}
      onClose={() => {
        setShowThumbPicker(false);
        setPreviewCoverPage(null);
      }}
    />
  );

  return (
    <>
      {isMdDesktop ? (
        <Dialog.Root
          open={open}
          modal={!showThumbPicker}
          disablePointerDismissal={showThumbPicker}
          onOpenChange={handleOpenChange}
          onOpenChangeComplete={onOpenChangeComplete}
        >
          <Dialog.Portal>
            <Dialog.Backdrop className="sheet-backdrop fixed inset-0 z-50 backdrop-blur-xs" />
            <Dialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <Dialog.Popup
                aria-label={item.title}
                className="dialog-center-popup relative flex max-h-[calc(var(--app-height)*0.88)] w-full max-w-2xl flex-row overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] shadow-2xl outline-none"
              >
                {/* Desktop left inspector column */}
                <aside className="relative z-20 flex w-[216px] shrink-0 flex-col gap-3 border-r border-[var(--border)] bg-[var(--surface)] p-5">
                  <button
                    type="button"
                    onClick={handleOpenThumbPicker}
                    className="group relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[var(--surface-2)] shadow-md focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                    title={t('detail.changeCover')}
                    aria-label={t('detail.changeCoverAria')}
                  >
                    <ArchiveThumbnail
                      id={item.id}
                      title={item.title}
                      page={previewCoverPage ?? undefined}
                      priority
                      className="h-full w-full"
                    />
                    <span className="pointer-events-none absolute inset-x-2 bottom-2 inline-flex items-center justify-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-[11px] font-semibold text-white opacity-0 backdrop-blur-xs transition group-hover:opacity-100 group-focus-visible:opacity-100">
                      <ImageIcon className="h-3.5 w-3.5" />
                      {t('detail.changeCoverAria')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePrimaryAction}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 text-sm font-bold text-white shadow-sm transition hover:brightness-110 active:scale-[0.98]"
                  >
                    <BookOpen className="h-4 w-4 shrink-0" />
                    <span className="truncate">{ctaLabel}</span>
                  </button>

                  <div className="relative flex items-center gap-2">
                    <button
                      type="button"
                      disabled={toggleFavorite.isPending}
                      aria-pressed={isFavorite}
                      onClick={() => toggleFavorite.mutate({ archiveId: item.id, favorite: !isFavorite })}
                      className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                        isFavorite
                          ? 'border-amber-400/50 bg-amber-400/12 text-amber-500 dark:text-amber-400'
                          : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      <Star className={`h-4 w-4 shrink-0 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                      <span className="truncate">{t('archive.favorite')}</span>
                    </button>

                    {renderOverflowMenu({
                      align: 'start',
                      triggerClassName:
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] transition hover:bg-[var(--surface-2)] data-[popup-open]:border-[var(--accent)]/50 data-[popup-open]:bg-[var(--accent-soft)] data-[popup-open]:text-[var(--accent)]',
                      iconClassName: 'h-4 w-4',
                    })}
                  </div>
                </aside>

                {/* Desktop right scrollable column */}
                <div className="min-w-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-5">
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        {renderCreatorEyebrow()}
                        <Dialog.Title className="break-words text-[18px] font-bold leading-snug text-[var(--fg)]">
                          {item.title}
                        </Dialog.Title>
                      </div>
                      <Dialog.Close
                        aria-label={t('common.close')}
                        className="-mr-1.5 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                      >
                        <X className="h-5 w-5" />
                      </Dialog.Close>
                    </div>
                    {renderProgressBlock(false)}
                  </div>

                  {renderBodySections()}
                </div>
              </Dialog.Popup>
            </Dialog.Viewport>

            {thumbPickerNode}
          </Dialog.Portal>
        </Dialog.Root>
      ) : (
        <Drawer.Root
          open={open}
          swipeDirection="down"
          modal={!showThumbPicker}
          disablePointerDismissal={showThumbPicker}
          onOpenChange={handleOpenChange}
          onOpenChangeComplete={onOpenChangeComplete}
        >
          <Drawer.Portal>
            <Drawer.Backdrop className="sheet-backdrop fixed inset-0 z-50 backdrop-blur-xs" />
            <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
              <Drawer.Popup
                aria-label={item.title}
                data-base-ui-swipe-ignore={showThumbPicker ? '' : undefined}
                className="drawer-bottom-popup relative flex max-h-[calc(var(--app-height)*0.92+3rem)] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-b-0 border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] shadow-2xl outline-none"
              >
                <div className="relative flex min-h-0 flex-1 flex-col">
                  {/* Mobile sheet drag-handle header */}
                  <div className="relative flex shrink-0 items-center justify-center px-4 pb-1 pt-2.5">
                    <div className="h-1 w-9 rounded-full bg-[var(--fg-muted)]/30" aria-hidden="true" />
                    <Drawer.Close
                      aria-label={t('common.close')}
                      className="absolute right-3 top-2 flex h-8 w-8 items-center justify-center rounded-full text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                    >
                      <X className="h-5 w-5" />
                    </Drawer.Close>
                  </div>

                  {/* Mobile scrollable content */}
                  <Drawer.Content className="min-w-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] pt-1">
                    {/* Mobile compact hero */}
                    <div className="flex items-start gap-3.5">
                      <button
                        type="button"
                        onClick={handleOpenThumbPicker}
                        title={t('detail.changeCover')}
                        aria-label={t('detail.changeCoverAria')}
                        className="relative aspect-[2/3] w-[84px] shrink-0 overflow-hidden rounded-xl bg-[var(--surface-2)] shadow-md focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                      >
                        <ArchiveThumbnail
                          id={item.id}
                          title={item.title}
                          page={previewCoverPage ?? undefined}
                          priority
                          className="h-full w-full"
                        />
                        <span className="pointer-events-none absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-xs">
                          <ImageIcon className="h-3.5 w-3.5" />
                        </span>
                      </button>
                      <div className="min-w-0 flex-1">
                        {renderCreatorEyebrow()}
                        <Drawer.Title className="break-words text-base font-bold leading-snug text-[var(--fg)]">
                          {item.title}
                        </Drawer.Title>
                        {renderProgressBlock(true)}
                      </div>
                    </div>

                    {renderBodySections()}
                  </Drawer.Content>

                  {/* Mobile floating glass pill dock (positioned above bottom bleed) */}
                  {!showThumbPicker && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-[var(--bg)] via-[var(--bg)]/85 to-transparent px-3 pt-4 pb-safe-3">
                      <div className="pointer-events-auto reader-float-btn relative mx-auto flex max-w-md items-center gap-2 rounded-full p-1.5">
                        <button
                          type="button"
                          onClick={handlePrimaryAction}
                          className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 text-sm font-bold text-white shadow-xs transition hover:brightness-110 active:scale-[0.98]"
                        >
                          <BookOpen className="h-4 w-4 shrink-0" />
                          <span className="truncate">{ctaLabel}</span>
                        </button>
                        <button
                          type="button"
                          disabled={toggleFavorite.isPending}
                          aria-pressed={isFavorite}
                          aria-label={t('archive.favorite')}
                          title={t('archive.favorite')}
                          onClick={() => toggleFavorite.mutate({ archiveId: item.id, favorite: !isFavorite })}
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50 ${
                            isFavorite
                              ? 'bg-amber-400/15 text-amber-500 dark:text-amber-400'
                              : 'text-[var(--fg)] hover:bg-[var(--surface-2)]'
                          }`}
                        >
                          <Star className={`h-[18px] w-[18px] ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                        </button>
                        {renderOverflowMenu({
                          align: 'end',
                          triggerClassName:
                            'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--fg)] transition hover:bg-[var(--surface-2)] data-[popup-open]:bg-[var(--accent-soft)] data-[popup-open]:text-[var(--accent)]',
                          iconClassName: 'h-[18px] w-[18px]',
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </Drawer.Popup>
            </Drawer.Viewport>

            <div data-base-ui-swipe-ignore="">{thumbPickerNode}</div>
          </Drawer.Portal>
        </Drawer.Root>
      )}

      <ConfirmModal
        open={confirmDelete}
        title={t('detail.deleteConfirmTitle')}
        message={t('detail.deleteConfirm', { title: item.title })}
        confirmLabel={t('detail.deleteConfirmAction')}
        tone="danger"
        busy={deleteArchive.isPending}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}
