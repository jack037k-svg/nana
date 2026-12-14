import { Check, Layers } from 'lucide-react';
import { api } from '@/api/client';
import { useI18n } from '@/i18n';
import { useCategories, useTankoubonsInfinite } from '@/queries/library';
import { useJobs } from '@/stores/jobs';

interface ArchiveCollectionsPanelProps {
  archiveId: string;
  onMutated: () => Promise<void>;
}

export function ArchiveCollectionsPanel({ archiveId, onMutated }: ArchiveCollectionsPanelProps) {
  const { notify } = useJobs();
  const { t, translateError } = useI18n();
  const { data: allCategories = [] } = useCategories();
  const {
    tanks: tankList,
    hasNextPage: hasMoreTanks,
    isFetchingNextPage: isFetchingMoreTanks,
    fetchNextPage: fetchMoreTanks,
  } = useTankoubonsInfinite(true);

  const staticCategories = allCategories.filter((c) => !c.dynamic);

  const handleToggleCategory = async (catId: string, included: boolean) => {
    try {
      if (included) {
        await api.removeArchiveFromCategory(catId, archiveId);
      } else {
        await api.addArchiveToCategory(catId, archiveId);
      }
      await onMutated();
    } catch (err) {
      notify(translateError(err, 'collectionsPanel.categoryUpdateFailed'), 'error');
    }
  };

  const handleToggleTankoubon = async (tankId: string, included: boolean) => {
    try {
      if (included) {
        await api.removeArchiveFromTankoubon(tankId, archiveId);
      } else {
        await api.addArchiveToTankoubon(tankId, archiveId);
      }
      await onMutated();
      notify(t(included ? 'collectionsPanel.seriesRemoved' : 'collectionsPanel.seriesAdded'));
    } catch (err) {
      notify(translateError(err, 'collectionsPanel.seriesUpdateFailed'), 'error');
    }
  };

  return (
    <div className="space-y-3 rounded-2xl bg-[var(--surface)] p-4">
      <div>
        <h3 className="mb-2 text-xs font-bold text-[var(--fg-muted)]">{t('collectionsPanel.collectionsHeading')}</h3>
        {staticCategories.length === 0 ? (
          <p className="text-xs text-[var(--fg-muted)]">{t('collectionsPanel.noStaticCollections')}</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {staticCategories.map((c) => {
              const included = c.archives.includes(archiveId);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void handleToggleCategory(c.id, included)}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    included
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
                  }`}
                >
                  {included && <Check className="h-3 w-3" />}
                  {c.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-[var(--border)] pt-3">
        <h3 className="mb-2 flex items-center gap-1 text-xs font-bold text-[var(--fg-muted)]">
          <Layers className="h-3.5 w-3.5" /> {t('collectionsPanel.seriesHeading')}
        </h3>
        {tankList.length === 0 ? (
          <p className="text-xs text-[var(--fg-muted)]">{t('collectionsPanel.noSeries')}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {tankList.map((t) => {
              const included = t.archives.includes(archiveId);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void handleToggleTankoubon(t.id, included)}
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    included
                      ? 'bg-indigo-600 text-white'
                      : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
                  }`}
                >
                  {included && <Check className="h-3 w-3" />}
                  {t.name}
                </button>
              );
            })}
            {hasMoreTanks && (
              <button
                type="button"
                onClick={() => void fetchMoreTanks()}
                disabled={isFetchingMoreTanks}
                className="rounded-full border border-dashed border-[var(--border)] px-3 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--surface-2)] disabled:opacity-50"
              >
                {isFetchingMoreTanks ? t('common.loading') : t('common.showMore')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
