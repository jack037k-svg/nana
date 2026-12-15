import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, LoaderCircle, Square, XCircle } from 'lucide-react';
import type { JobFailureItem, JobStatus } from '@/api/types';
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

function parseJobFailures(raw: unknown): JobFailureItem[] {
  if (!Array.isArray(raw)) return [];
  const out: JobFailureItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const path = typeof obj.path === 'string' ? obj.path : '';
    const title = typeof obj.title === 'string' ? obj.title : '';
    const error = typeof obj.error === 'string' ? obj.error : '';
    const id = typeof obj.id === 'string' ? obj.id : '';
    const page = typeof obj.page === 'number' && Number.isFinite(obj.page) && obj.page > 0 ? Math.floor(obj.page) : 1;
    if (!path && !title && !error) continue;
    out.push({ id, title, path, page, error });
  }
  return out;
}

export function JobHistoryList({ recentJobs }: { recentJobs: JobStatus[] }) {
  const { locale, t, formatNumber, translateError } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const [expandedFailures, setExpandedFailures] = useState<Record<number, boolean>>({});
  const visibleHistory = showAll ? recentJobs : recentJobs.slice(0, 5);

  const toggleFailures = (jobID: number) => {
    setExpandedFailures((prev) => ({ ...prev, [jobID]: !prev[jobID] }));
  };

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
            const failures = parseJobFailures(job.notes?.failures);
            const isFailuresOpen = Boolean(expandedFailures[job.id]);
            const totalFailed =
              typeof job.notes?.failed === 'number' && Number.isFinite(job.notes.failed)
                ? Math.floor(job.notes.failed)
                : failures.length;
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
                {failures.length > 0 && (
                  <div className="mt-1">
                    <button
                      type="button"
                      onClick={() => toggleFailures(job.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-500 hover:underline"
                    >
                      {isFailuresOpen ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                      {isFailuresOpen
                        ? t('settings.jobFailuresHide')
                        : t('settings.jobFailuresShow', { count: formatNumber(failures.length) })}
                    </button>
                    {isFailuresOpen && (
                      <div className="mt-1.5 max-h-60 divide-y divide-[var(--border)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface-1)]/60">
                        {failures.map((f, idx) => (
                          <div key={`${f.id || idx}-${f.page}`} className="space-y-0.5 px-2.5 py-2 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="min-w-0 truncate font-semibold">
                                {f.title || f.id}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--fg-muted)]">
                                {t('settings.jobFailurePage', { page: f.page })}
                              </span>
                            </div>
                            {f.path && (
                              <div className="break-all font-mono text-[10px] text-[var(--fg-muted)]">
                                {f.path}
                              </div>
                            )}
                            {f.error && <div className="break-all text-[10px] text-rose-500">{f.error}</div>}
                          </div>
                        ))}
                        {totalFailed > failures.length && (
                          <div className="px-2.5 py-1.5 text-[10px] text-[var(--fg-muted)]">
                            {t('settings.jobFailuresTruncated', {
                              shown: formatNumber(failures.length),
                              total: formatNumber(totalFailed),
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
