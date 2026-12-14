import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Layers, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AppShell } from '@/components/AppShell';
import { ArchiveThumbnail } from '@/components/ArchiveThumbnail';
import { useInfiniteScroll } from '@/hooks/useInfiniteScroll';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useTankoubonsInfinite } from '@/queries/library';
import { useJobs } from '@/stores/jobs';

export function TankoubonListView() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useJobs();
  const { t, formatNumber, formatCount, translateError } = useI18n();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const {
    tanks,
    totalCount,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
  } = useTankoubonsInfinite(true);

  useInfiniteScroll(loadMoreRef, {
    enabled: Boolean(hasNextPage) && !isFetchingNextPage && !isLoading,
    onLoadMore: () => void fetchNextPage(),
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      await api.createTankoubon(newName.trim());
      setNewName('');
      setCreating(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.tankoubons });
      notify(t('tankoubons.created'), 'success');
    } catch (err) {
      notify(translateError(err, 'tankoubons.createFailed'), 'error');
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(t('tankoubons.deleteConfirm', { name }))) return;
    try {
      await api.deleteTankoubon(id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.tankoubons });
      notify(t('tankoubons.deleted'));
    } catch (err) {
      notify(translateError(err, 'tankoubons.deleteFailed'), 'error');
    }
  };

  return (
    <AppShell
      title={t('tankoubons.title')}
      onTitleClick={() => setCreating(false)}
      headerRight={
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white"
        >
          <Plus className="h-3.5 w-3.5" /> {t('common.new')}
        </button>
      }
    >
      {creating && (
        <form
          onSubmit={handleCreate}
          className="mb-4 flex items-center gap-2 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3.5 shadow-sm"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t('tankoubons.namePlaceholder')}
            required
            className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2 text-base focus:border-[var(--accent)] focus:outline-none sm:text-sm"
          />
          <button
            type="submit"
            className="rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
          >
            {t('common.create')}
          </button>
        </form>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-[var(--fg-muted)]">
          <LoaderCircle className="h-5 w-5 animate-spin text-[var(--accent)]" />
          <span>{t('common.loading')}</span>
        </div>
      ) : tanks.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--border)] py-16 text-center text-sm text-[var(--fg-muted)]">
          {t('tankoubons.empty')}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {tanks.map((tank) => (
              <div
                key={tank.id}
                onClick={() => navigate(`/tankoubons/${encodeURIComponent(tank.id)}`)}
                className="group relative aspect-[2/3] cursor-pointer overflow-hidden rounded-2xl bg-[var(--surface-2)] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <ArchiveThumbnail id={tank.id} title={tank.name} isTankoubon className="h-full w-full" />
                <div className="absolute left-2 top-2 inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-indigo-600/90 px-2 py-0.5 text-[11px] font-semibold text-white">
                  <Layers className="h-3 w-3 shrink-0" /> {formatCount('volume', tank.archives.length)}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDelete(tank.id, tank.name);
                  }}
                  className="absolute right-2 top-2 rounded-full bg-black/55 p-1.5 text-white opacity-0 transition hover:bg-rose-600 group-hover:opacity-100"
                  aria-label={t('common.delete')}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pb-2.5 pt-8 text-white">
                  <p className="line-clamp-2 text-xs font-semibold sm:text-sm">{tank.name}</p>
                </div>
              </div>
            ))}
          </div>

          <div ref={loadMoreRef} className="mt-6 flex justify-center py-2">
            {isFetchingNextPage ? (
              <div className="inline-flex items-center gap-2 text-xs text-[var(--fg-muted)]">
                <LoaderCircle className="h-4 w-4 animate-spin text-[var(--accent)]" />
                <span>{t('common.loadingMore')}</span>
              </div>
            ) : hasNextPage ? (
              <button
                type="button"
                onClick={() => void fetchNextPage()}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2 text-xs font-semibold text-[var(--fg)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                {t('tankoubons.loadMoreList', {
                  shown: formatNumber(tanks.length),
                  total: formatCount('item', totalCount),
                })}
              </button>
            ) : null}
          </div>
        </>
      )}
    </AppShell>
  );
}
