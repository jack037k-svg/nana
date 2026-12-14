import { LoaderCircle, Square } from 'lucide-react';
import type { JobStatus } from '@/api/types';
import { useI18n } from '@/i18n';
import { getJobLabelKey, getJobPhaseKey, getJobProgress } from '@/lib/jobFormat';

interface JobProgressCardProps {
  job: JobStatus;
  cancelling: boolean;
  onCancel: (jobId: number) => void;
  variant?: 'toast' | 'panel';
}

export function JobProgressCard({
  job,
  cancelling,
  onCancel,
  variant = 'panel',
}: JobProgressCardProps) {
  const { t, formatNumber } = useI18n();
  const label = t(getJobLabelKey(job.task, job.notes));
  const phaseKey = getJobPhaseKey(job.notes?.phase);
  const progress = getJobProgress(job);

  const containerClass =
    variant === 'toast'
      ? 'pointer-events-auto w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)]/95 px-3.5 py-2.5 text-sm shadow-xl backdrop-blur'
      : 'rounded-2xl border border-[var(--accent)]/35 bg-[var(--accent-soft)]/30 p-3';

  return (
    <div className={containerClass}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
          <div className="min-w-0">
            <div className={variant === 'toast' ? 'truncate font-semibold leading-tight' : 'truncate text-sm font-semibold'}>
              {label}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--fg-muted)]">
              {phaseKey && <span>{t(phaseKey)}</span>}
              {progress.determinate && (
                <span className="tabular-nums">
                  {formatNumber(progress.processed)} / {formatNumber(progress.total)} ({progress.percent}%)
                </span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={cancelling}
          onClick={() => onCancel(job.id)}
          title={cancelling ? t('job.cancelling') : t('job.cancel')}
          aria-label={cancelling ? t('job.cancelling') : t('job.cancel')}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
            variant === 'toast'
              ? 'bg-[var(--surface-2)] text-[var(--fg-muted)] hover:bg-rose-500/15 hover:text-rose-500'
              : 'border border-rose-500/30 bg-[var(--surface)] text-rose-500 hover:bg-rose-500/10'
          }`}
        >
          <Square className="h-2.5 w-2.5 fill-current" />
          <span>{cancelling ? t('job.cancelling') : t('job.cancel')}</span>
        </button>
      </div>

      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
        {progress.determinate ? (
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
            style={{ width: `${progress.percent ?? 0}%` }}
          />
        ) : (
          <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--accent)]/80" />
        )}
      </div>
    </div>
  );
}
