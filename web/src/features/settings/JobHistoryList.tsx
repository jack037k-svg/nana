import { useState } from 'react';
import { CheckCircle2, LoaderCircle, Square, XCircle } from 'lucide-react';
import type { JobStatus } from '@/api/types';
import { useI18n } from '@/i18n';
import { formatTimestamp } from '@/lib/format';
import { formatJobDuration, formatJobSummary, getJobLabelKey } from '@/lib/jobFormat';

function JobStateBadge({ state }: { state: JobStatus['state'] }) {
  const { t } = useI18n();
  switch (state) {
    case 'active':
    case 'inactive':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
          <LoaderCircle className="h-3 w-3 animate-spin" />
          {t('job.stateActive')}
        </span>
      );
    case 'finished':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-500">
          <CheckCircle2 className="h-3 w-3" />
          {t('job.stateFinished')}
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-500">
          <Square className="h-2.5 w-2.5 fill-current" />
          {t('job.stateCancelled')}
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-500">
          <XCircle className="h-3 w-3" />
          {t('job.stateFailed')}
        </span>
      );
  }
}

export function JobHistoryList({ recentJobs }: { recentJobs: JobStatus[] }) {
  const { locale, t, formatNumber, translateError } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const visibleHistory = showAll ? recentJobs : recentJobs.slice(0, 5);

  return (
    <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
      <div className="flex items-center justify-between">
        <div className="text-xs font-bold text-[var(--fg-muted)]">{t('settings.jobHistoryHeading')}</div>
        {recentJobs.length > 5 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            {showAll
              ? t('settings.jobHistoryShowLess')
              : t('settings.jobHistoryShowAll', { count: formatNumber(recentJobs.length) })}
          </button>
        )}
      </div>

      {recentJobs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border)] px-4 py-5 text-center text-xs text-[var(--fg-muted)]">
          {t('settings.jobHistoryEmpty')}
        </div>
      ) : (
        <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--bg)]/40">
          {visibleHistory.map((job) => {
            const label = t(getJobLabelKey(job.task, job.notes));
            const summary = formatJobSummary(job.task, job.notes, locale);
            const duration = formatJobDuration(job.created_at, job.updated_at, locale);
            const errMsg = job.error ? translateError(job.error, 'common.unknownError') : '';
            return (
              <div key={job.id} className="flex flex-col gap-1 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-xs font-semibold">{label}</span>
                    <JobStateBadge state={job.state} />
                  </div>
                  <div className="flex items-center gap-2 text-[11px] tabular-nums text-[var(--fg-muted)]">
                    <span>{formatTimestamp(job.created_at, locale)}</span>
                    <span>·</span>
                    <span>{duration}</span>
                  </div>
                </div>
                {summary && <div className="text-[11px] text-[var(--fg-muted)]">{summary}</div>}
                {errMsg && <div className="text-[11px] text-rose-500">{errMsg}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
