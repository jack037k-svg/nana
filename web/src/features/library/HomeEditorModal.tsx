import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Cloud,
  Eye,
  EyeOff,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { HomePreferences, HomeShelf } from '@/api/types';
import { ModalSheet } from '@/components/ModalSheet';
import { ToggleRow } from '@/components/ToggleRow';
import { useI18n } from '@/i18n';
import {
  createDefaultHomePreferences,
  formatShelfSummary,
  MAX_HOME_SHELVES,
  resolveShelfTitle,
} from '@/lib/homeShelves';
import { queryKeys } from '@/queries/keys';
import { useHomePreferences } from '@/queries/library';
import { useUpdateHomePreferencesMutation } from '@/queries/mutations';
import { HomeShelfAddView } from './HomeShelfAddView';
import { HomeShelfDetailEditor } from './HomeShelfDetailEditor';
import { HomeShelfIcon } from './HomeShelfIcon';

interface HomeEditorModalProps {
  open: boolean;
  initialDraft?: HomeShelf;
  onClose: () => void;
}

type EditorView = 'list' | 'add' | 'detail';

function shelfRowIcon(shelf: HomeShelf) {
  return <HomeShelfIcon shelf={shelf} className="h-4 w-4 shrink-0 text-[var(--accent)]" />;
}

export function HomeEditorModal({ open, initialDraft, onClose }: HomeEditorModalProps) {
  if (!open) return null;
  const contentKey = initialDraft ? `pin:${initialDraft.id}` : 'list';
  return <HomeEditorModalContent key={contentKey} open={open} initialDraft={initialDraft} onClose={onClose} />;
}

function HomeEditorModalContent({ open, initialDraft, onClose }: HomeEditorModalProps) {
  const { t, formatCount } = useI18n();
  const queryClient = useQueryClient();
  const { data: homePrefsData } = useHomePreferences(open);
  const updateHomePrefs = useUpdateHomePreferencesMutation();
  const prefs = homePrefsData ?? createDefaultHomePreferences();
  const pendingShelvesRef = useRef<HomePreferences | null>(null);

  const [view, setView] = useState<EditorView>(initialDraft ? 'detail' : 'list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<HomeShelf | null>(initialDraft ?? null);
  const [openedFromPin, setOpenedFromPin] = useState(Boolean(initialDraft));
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const getLatestPrefs = (): HomePreferences =>
    pendingShelvesRef.current ??
    queryClient.getQueryData<HomePreferences>(queryKeys.homePreferences) ??
    prefs;

  const persist = (nextShowAllBooks: boolean, nextShelves: HomeShelf[], toastMessage?: string) => {
    const nextPrefs: HomePreferences = {
      version: 1,
      customized: true,
      showAllBooks: nextShowAllBooks,
      shelves: nextShelves,
    };
    pendingShelvesRef.current = nextPrefs;
    updateHomePrefs.mutate(
      {
        body: { showAllBooks: nextShowAllBooks, shelves: nextShelves },
        toastMessage: toastMessage ?? t('homeEditor.savedSynced'),
      },
      {
        onSettled: () => {
          if (pendingShelvesRef.current === nextPrefs) {
            pendingShelvesRef.current = null;
          }
        },
      }
    );
  };

  const moveShelf = (fromIdx: number, toIdx: number) => {
    const current = getLatestPrefs();
    if (toIdx < 0 || toIdx >= current.shelves.length || fromIdx === toIdx) return;
    const next = [...current.shelves];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    persist(current.showAllBooks, next);
  };

  const toggleVisibility = (id: string) => {
    const current = getLatestPrefs();
    const next = current.shelves.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s));
    persist(current.showAllBooks, next);
  };

  const deleteShelf = (id: string) => {
    const current = getLatestPrefs();
    const next = current.shelves.filter((s) => s.id !== id);
    persist(current.showAllBooks, next, t('homeEditor.deletedToast'));
  };

  const handleReset = () => {
    const def = createDefaultHomePreferences();
    persist(def.showAllBooks, def.shelves, t('homeEditor.resetToast'));
  };

  const handleAddShelves = (toAdd: HomeShelf[]) => {
    if (toAdd.length === 0) return;
    const current = getLatestPrefs();
    const next = [...current.shelves, ...toAdd].slice(0, MAX_HOME_SHELVES);
    persist(current.showAllBooks, next, t('homeEditor.addedCountToast', { count: toAdd.length }));
    setView('list');
  };

  const handleSaveDraft = () => {
    if (!draft) return;
    const current = getLatestPrefs();
    const next = editingId
      ? current.shelves.map((s) => (s.id === editingId ? draft : s))
      : [...current.shelves, draft].slice(0, MAX_HOME_SHELVES);
    const title = resolveShelfTitle(draft, t);
    persist(
      current.showAllBooks,
      next,
      openedFromPin ? t('homeEditor.pinnedToast', { title }) : t('homeEditor.savedSynced')
    );
    setDraft(null);
    setEditingId(null);
    if (openedFromPin) {
      setOpenedFromPin(false);
      onClose();
    } else {
      setView('list');
    }
  };

  const handleCancelDetail = () => {
    setDraft(null);
    setEditingId(null);
    if (openedFromPin) {
      setOpenedFromPin(false);
      onClose();
    } else {
      setView('list');
    }
  };

  const titleNode = (
    <span className="flex min-w-0 items-center gap-2">
      {view !== 'list' && !openedFromPin && (
        <button
          type="button"
          onClick={() => {
            setDraft(null);
            setEditingId(null);
            setView('list');
          }}
          className="-ml-1 shrink-0 rounded-full p-1 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
          aria-label={t('common.back')}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      )}
      <span className="truncate">
        {view === 'add'
          ? t('homeEditor.addShelfTitle')
          : view === 'detail'
            ? editingId
              ? t('homeEditor.editShelfTitle')
              : openedFromPin
                ? t('homeEditor.pinShelfModalTitle')
                : t('homeEditor.newShelfTitle')
            : t('homeEditor.editHome')}
      </span>
      {view === 'list' && (
        <span className="hidden shrink-0 items-center gap-1 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--fg-muted)] sm:inline-flex">
          <Cloud className="h-3 w-3" />
          <span>{t('homeEditor.syncedBadge')}</span>
        </span>
      )}
    </span>
  );

  const footerNode =
    view === 'list' ? (
      <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-5 py-3">
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{t('common.reset')}</span>
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-bold text-white transition hover:opacity-90"
        >
          {t('homeEditor.done')}
        </button>
      </div>
    ) : view === 'detail' ? (
      <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
        <button
          type="button"
          onClick={handleCancelDetail}
          className="rounded-full border border-[var(--border)] px-4 py-2 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-2)]"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={handleSaveDraft}
          className="rounded-full bg-[var(--accent)] px-5 py-2 text-xs font-bold text-white transition hover:opacity-90"
        >
          {t('common.save')}
        </button>
      </div>
    ) : undefined;

  const remainingSlots = Math.max(0, MAX_HOME_SHELVES - prefs.shelves.length);

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={titleNode}
      maxWidthClass="max-w-xl"
      bodyClassName="flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5"
      footer={footerNode}
    >
      {view === 'list' && (
        <>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
            <ToggleRow
              label={t('homeEditor.showAllBooksLabel')}
              desc={t('homeEditor.showAllBooksDesc')}
              checked={prefs.showAllBooks}
              onChange={(checked) => persist(checked, prefs.shelves)}
            />
          </div>

          <div className="space-y-1.5">
            {prefs.shelves.map((shelf, idx) => {
              const title = resolveShelfTitle(shelf, t);
              const isOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
              return (
                <div
                  key={shelf.id}
                  draggable
                  onDragStart={(e) => {
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== idx) setDragOverIndex(idx);
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === idx) setDragOverIndex(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null) moveShelf(dragIndex, idx);
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={`flex min-h-[56px] items-center justify-between gap-2 rounded-2xl border px-2.5 py-2 transition ${
                    isOver
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  } ${shelf.visible ? '' : 'opacity-55'}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0 cursor-grab text-[var(--fg-muted)] active:cursor-grabbing">
                      <GripVertical className="h-4 w-4" />
                    </span>
                    {shelfRowIcon(shelf)}
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-xs font-bold ${shelf.visible ? '' : 'line-through'}`}>
                        {title}
                      </div>
                      <div className="truncate text-[11px] text-[var(--fg-muted)]">
                        {formatShelfSummary(shelf, t, formatCount)}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveShelf(idx, idx - 1)}
                      className="rounded-lg p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:opacity-25"
                      title={t('nav.moveUp')}
                      aria-label={t('nav.moveItemUp', { label: title })}
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === prefs.shelves.length - 1}
                      onClick={() => moveShelf(idx, idx + 1)}
                      className="rounded-lg p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)] disabled:opacity-25"
                      title={t('nav.moveDown')}
                      aria-label={t('nav.moveItemDown', { label: title })}
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleVisibility(shelf.id)}
                      className={`rounded-lg p-1.5 transition hover:bg-[var(--surface-2)] ${
                        shelf.visible ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
                      }`}
                      title={shelf.visible ? t('nav.hide') : t('nav.show')}
                      aria-label={
                        shelf.visible
                          ? t('nav.hideItem', { label: title })
                          : t('nav.showItem', { label: title })
                      }
                    >
                      {shelf.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(shelf.id);
                        setOpenedFromPin(false);
                        setDraft({ ...shelf });
                        setView('detail');
                      }}
                      className="rounded-lg p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg)]"
                      title={t('homeEditor.editShelfTitle')}
                      aria-label={t('homeEditor.editShelfTitle')}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteShelf(shelf.id)}
                      className="rounded-lg p-1.5 text-[var(--fg-muted)] transition hover:bg-[var(--surface-2)] hover:text-rose-500"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            disabled={remainingSlots <= 0}
            onClick={() => setView('add')}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--accent)]/50 bg-[var(--accent-soft)]/50 py-2.5 text-xs font-bold text-[var(--accent)] transition hover:bg-[var(--accent-soft)] disabled:opacity-45"
          >
            <Plus className="h-4 w-4" />
            <span>{t('homeEditor.addShelfButton')}</span>
          </button>

          {remainingSlots <= 0 && (
            <p className="text-center text-[11px] text-amber-600 dark:text-amber-400">
              {t('homeEditor.maxShelvesReached', { max: MAX_HOME_SHELVES })}
            </p>
          )}
        </>
      )}

      {view === 'add' && (
        <HomeShelfAddView
          existingShelves={prefs.shelves}
          remainingSlots={remainingSlots}
          onAddShelves={handleAddShelves}
          onOpenCustomDetail={(newDraft) => {
            setEditingId(null);
            setOpenedFromPin(false);
            setDraft(newDraft);
            setView('detail');
          }}
        />
      )}

      {view === 'detail' && draft && (
        <HomeShelfDetailEditor draft={draft} onChange={setDraft} />
      )}
    </ModalSheet>
  );
}
