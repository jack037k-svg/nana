import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, FileUp, LoaderCircle, Upload, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { ModalSheet } from '@/components/ModalSheet';
import { useI18n } from '@/i18n';
import { extractCategoryStats, mergeUniqueTags, parseTagsString, serializeTags } from '@/lib/tags';
import { invalidateArchiveMutations } from '@/queries/keys';
import { useTagStats } from '@/queries/library';
import { useJobActions } from '@/stores/jobs';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  onOpenChangeComplete?: (open: boolean) => void;
}

interface QueuedFile {
  id: string;
  file: File;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
}

let nextUploadItemSeq = 1;
function createUploadItemId(): string {
  nextUploadItemSeq += 1;
  return `upload-${Date.now()}-${nextUploadItemSeq}`;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export function UploadModal({ open, onClose, onOpenChangeComplete }: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const queueRef = useRef<QueuedFile[]>([]);
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const { locale, t, formatCount, translateError } = useI18n();

  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [categoryName, setCategoryName] = useState('');
  const [tags, setTags] = useState('');
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  const { data: tagStats = [] } = useTagStats(open);
  const categories = useMemo(() => extractCategoryStats(tagStats, locale), [tagStats, locale]);

  const addFiles = (files: FileList | null) => {
    if (!files || uploading) return;
    const next: QueuedFile[] = Array.from(files).map((file) => ({
      id: createUploadItemId(),
      file,
      progress: 0,
      status: 'pending',
    }));
    setQueue((prev) => [...prev, ...next]);
  };

  const removeItem = (id: string) => {
    if (uploading) return;
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleCancelUpload = () => {
    abortControllerRef.current?.abort();
  };

  const handleUploadAll = async () => {
    const snapshot = queueRef.current;
    if (snapshot.length === 0 || uploading) return;
    setUploading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    let successCount = 0;

    const mergedTags = serializeTags(
      mergeUniqueTags(
        parseTagsString(tags),
        categoryName ? [{ namespace: 'category', text: categoryName }] : []
      )
    );

    const updateItem = (id: string, patch: Partial<QueuedFile>) => {
      setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
    };

    try {
      for (const item of snapshot) {
        if (controller.signal.aborted) break;
        if (item.status === 'done') continue;
        updateItem(item.id, { status: 'uploading', progress: 0, error: undefined });
        try {
          await api.uploadArchive(
            item.file,
            {
              tags: mergedTags || undefined,
            },
            (pct) => {
              updateItem(item.id, { progress: pct });
            },
            controller.signal
          );
          successCount++;
          updateItem(item.id, { status: 'done', progress: 100 });
        } catch (err) {
          if (isAbortError(err)) {
            updateItem(item.id, { status: 'pending', progress: 0 });
            break;
          }
          const msg = translateError(err, 'common.failed');
          updateItem(item.id, { status: 'error', error: msg });
        }
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setUploading(false);
    }

    if (successCount > 0) {
      await invalidateArchiveMutations(queryClient);
      notify(t('upload.uploadedCount', { count: formatCount('item', successCount) }), 'success');
    }
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      onOpenChangeComplete={onOpenChangeComplete}
      closeDisabled={uploading}
      title={
        <>
          <Upload className="h-4 w-4 text-[var(--accent)]" />
          <span>{t('upload.title')}</span>
        </>
      }
      bodyClassName="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5"
      footer={
        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-4 pt-3 pb-safe-3">
          {uploading ? (
            <button
              type="button"
              onClick={handleCancelUpload}
              className="rounded-full bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/25"
            >
              {t('common.cancel')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setQueue([]);
                onClose();
              }}
              className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold"
            >
              {t('common.close')}
            </button>
          )}
          <button
            type="button"
            disabled={uploading || queue.length === 0}
            onClick={() => void handleUploadAll()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
          >
            {uploading && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            {t('upload.startButton', { count: queue.length })}
          </button>
        </div>
      }
    >
      <div
        onDragOver={(e) => {
          if (!uploading) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (!uploading) addFiles(e.dataTransfer.files);
        }}
        onClick={() => {
          if (!uploading) inputRef.current?.click();
        }}
        aria-disabled={uploading}
        className={`flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-8 text-center transition ${
          uploading ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-[var(--accent)]'
        }`}
      >
        <FileUp className="h-8 w-8 text-[var(--accent)]" />
        <p className="text-sm font-semibold">{t('upload.dropPrompt')}</p>
        <p className="text-xs text-[var(--fg-muted)]">{t('upload.supportedTypes')}</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          disabled={uploading}
          accept=".cbz,.zip"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--fg-muted)]">
            {t('upload.targetCategory')}
          </label>
          <select
            value={categoryName}
            disabled={uploading}
            onChange={(e) => setCategoryName(e.target.value)}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base disabled:opacity-60 sm:text-sm"
          >
            <option value="">{t('common.none')}</option>
            {categories.map((c) => (
              <option key={c.text} value={c.text}>
                {c.text}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--fg-muted)]">
            {t('upload.initialTags')}
          </label>
          <input
            type="text"
            value={tags}
            disabled={uploading}
            onChange={(e) => setTags(e.target.value)}
            placeholder={t('upload.initialTagsPlaceholder')}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base disabled:opacity-60 sm:text-sm"
          />
        </div>
      </div>

      {queue.length > 0 && (
        <div className="space-y-2">
          {queue.map((item) => (
            <div key={item.id} className="rounded-2xl bg-[var(--surface)] p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{item.file.name}</span>
                {item.status === 'done' && <CircleCheck className="h-4 w-4 shrink-0 text-emerald-500" />}
                {item.status === 'uploading' && <span className="shrink-0 font-bold">{item.progress}%</span>}
                {item.status === 'pending' && !uploading && (
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    onClick={() => removeItem(item.id)}
                    className="text-[var(--fg-muted)] hover:text-rose-500"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {(item.status === 'uploading' || item.status === 'done') && (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${item.progress}%` }} />
                </div>
              )}
              {item.error && <p className="mt-1 text-rose-500">{item.error}</p>}
            </div>
          ))}
        </div>
      )}
    </ModalSheet>
  );
}
