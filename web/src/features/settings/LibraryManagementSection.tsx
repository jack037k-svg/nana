import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CacheClearTarget } from '@/api/types';
import { ConfirmModal } from '@/components/ConfirmModal';
import { JobProgressCard } from '@/components/JobProgressCard';
import { useI18n } from '@/i18n';
import { formatBytes } from '@/lib/format';
import { useMissingArchives, useRescanLibrary, useSystemStatus } from '@/queries/library';
import {
  useClearCacheMutation,
  useLaunchJobMutation,
  usePurgeMissingAllMutation,
  usePurgeMissingOneMutation,
} from '@/queries/mutations';
import { useJobActions, useJobsList } from '@/stores/jobs';
import { JobHistoryList } from './JobHistoryList';
import { MaintenanceActionsCard } from './MaintenanceActionsCard';
import { MissingArchivesPanel } from './MissingArchivesPanel';
import { StorageOverviewCard } from './StorageOverviewCard';

interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void;
}

export function LibraryManagementSection() {
  const { t, formatCount } = useI18n();
  const { jobs: activeJobs, recentJobs, cancellingIds, isTaskRunning } = useJobsList();
  const { cancelJob, refreshJobs } = useJobActions();
  const { rescan, rescanning } = useRescanLibrary();
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);

  const { data: status, isFetching: statusFetching, refetch: refetchStatus } = useSystemStatus(true);
  const { data: missingData, refetch: refetchMissing } = useMissingArchives(true);

  const launchJob = useLaunchJobMutation();
  const clearCache = useClearCacheMutation();
  const purgeOne = usePurgeMissingOneMutation();
  const purgeAll = usePurgeMissingAllMutation();

  const missingItems = missingData?.items ?? [];
  const missingCount = status?.missingArchives ?? missingItems.length;

  const isReapplying =
    (launchJob.isPending && launchJob.variables?.task === 'reapplyPathRules') ||
    isTaskRunning('reapplyPathRules');
  const isRegenThumbs =
    (launchJob.isPending && launchJob.variables?.task === 'regenThumbs') ||
    isTaskRunning('regenThumbs');

  const handleRefreshAll = async () => {
    await Promise.all([refetchStatus(), refetchMissing(), refreshJobs()]);
  };

  const handleReapplyRules = () => {
    if (isReapplying) return;
    launchJob.mutate({
      task: 'reapplyPathRules',
    });
  };

  const handleRegenThumbs = (force: boolean) => {
    if (isRegenThumbs) return;
    if (force) {
      setConfirmState({
        title: t('settings.libraryMgmtHeading'),
        message: t('settings.regenAllThumbsConfirm'),
        confirmLabel: t('common.retry'),
        tone: 'primary',
        onConfirm: () => {
          setConfirmState(null);
          launchJob.mutate({ task: 'regenThumbs', force: true });
        },
      });
      return;
    }
    launchJob.mutate({
      task: 'regenThumbs',
      force,
    });
  };

  const handleClearCache = (target: CacheClearTarget) => {
    if (clearCache.isPending) return;
    if (target === 'pageThumbs') {
      const sizeLabel = formatBytes(status?.pageCacheBytes ?? 0);
      setConfirmState({
        title: t('settings.libraryMgmtHeading'),
        message: t('settings.clearPageCacheConfirm', { size: sizeLabel }),
        confirmLabel: t('common.delete'),
        tone: 'danger',
        onConfirm: () => {
          setConfirmState(null);
          clearCache.mutate(target);
        },
      });
      return;
    }
    clearCache.mutate(target);
  };

  const handlePurgeOne = (id: string, title: string) => {
    if (purgeOne.isPending || purgeAll.isPending) return;
    setConfirmState({
      title: t('common.delete'),
      message: t('settings.missingPurgeOneConfirm', { title }),
      confirmLabel: t('common.delete'),
      tone: 'danger',
      onConfirm: () => {
        setConfirmState(null);
        purgeOne.mutate(id);
      },
    });
  };

  const handlePurgeAll = () => {
    if (purgeOne.isPending || purgeAll.isPending || missingItems.length === 0) return;
    setConfirmState({
      title: t('common.delete'),
      message: t('settings.missingPurgeAllConfirm', { count: formatCount('item', missingItems.length) }),
      confirmLabel: t('common.delete'),
      tone: 'danger',
      onConfirm: () => {
        setConfirmState(null);
        purgeAll.mutate(missingItems.length);
      },
    });
  };

  return (
    <section className="space-y-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.libraryMgmtHeading')}</h2>
        <button
          type="button"
          onClick={() => void handleRefreshAll()}
          disabled={statusFetching}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3 py-1 text-xs font-semibold text-[var(--fg-muted)] transition hover:bg-[var(--surface-3)] hover:text-[var(--fg)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${statusFetching ? 'animate-spin' : ''}`} />
          {t('settings.libraryStatusRefresh')}
        </button>
      </div>

      <StorageOverviewCard status={status} missingCount={missingCount} />

      {activeJobs.length > 0 && (
        <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
          <div className="text-xs font-bold text-[var(--fg-muted)]">{t('settings.activeJobsHeading')}</div>
          <div className="space-y-2">
            {activeJobs.map((job) => (
              <JobProgressCard
                key={job.id}
                job={job}
                cancelling={cancellingIds.has(job.id)}
                onCancel={(id) => void cancelJob(id)}
                variant="panel"
              />
            ))}
          </div>
        </div>
      )}

      <MaintenanceActionsCard
        status={status}
        rescanning={rescanning}
        isReapplying={isReapplying}
        isRegenThumbs={isRegenThumbs}
        clearingCache={clearCache.isPending}
        onRescan={() => void rescan()}
        onReapplyRules={handleReapplyRules}
        onRegenThumbs={handleRegenThumbs}
        onClearCache={handleClearCache}
      />

      <MissingArchivesPanel
        items={missingItems}
        rescanning={rescanning}
        purging={purgeOne.isPending || purgeAll.isPending}
        onRescan={() => void rescan()}
        onPurgeOne={handlePurgeOne}
        onPurgeAll={handlePurgeAll}
      />

      <JobHistoryList recentJobs={recentJobs} />

      <ConfirmModal
        open={confirmState !== null}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmLabel={confirmState?.confirmLabel ?? t('common.delete')}
        tone={confirmState?.tone ?? 'danger'}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => confirmState?.onConfirm()}
      />
    </section>
  );
}
