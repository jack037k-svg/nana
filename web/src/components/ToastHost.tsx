import { useLocation } from 'react-router';
import { CircleCheck, CircleAlert, Info, LoaderCircle, X } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useJobs } from '@/stores/jobs';

export function ToastHost() {
  const { toasts, jobs, dismissToast } = useJobs();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const isReaderRoute = pathname.startsWith('/read/');

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4 ${
        isReaderRoute
          ? 'top-[calc(4.5rem+env(safe-area-inset-top,0px))]'
          : 'bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]'
      }`}
    >
      {jobs.map((job) => (
        <div
          key={job.jobId}
          className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm shadow-lg"
        >
          <LoaderCircle className="h-4 w-4 animate-spin text-[var(--accent)]" />
          <span className="font-medium">{t(job.labelKey)}</span>
          <span className="text-xs text-[var(--fg-muted)]">#{job.jobId}</span>
        </div>
      ))}

      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm shadow-xl"
        >
          {toast.tone === 'success' && <CircleCheck className="h-4 w-4 shrink-0 text-emerald-500" />}
          {toast.tone === 'error' && <CircleAlert className="h-4 w-4 shrink-0 text-rose-500" />}
          {toast.tone === 'info' && <Info className="h-4 w-4 shrink-0 text-[var(--accent)]" />}
          <span className="leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="ml-1 rounded-full p-1 text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
            aria-label={t('common.close')}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
