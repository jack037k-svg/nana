import { useLocation } from 'react-router';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { JobProgressCard } from '@/components/JobProgressCard';
import { useI18n } from '@/i18n';
import { useJobActions, useJobsList, useToasts } from '@/stores/jobs';

export function ToastHost() {
  const toasts = useToasts();
  const { jobs, cancellingIds } = useJobsList();
  const { dismissToast, cancelJob } = useJobActions();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const isReaderRoute = pathname.startsWith('/read/');

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-4 ${
        isReaderRoute
          ? 'top-[calc(4.5rem+env(safe-area-inset-top,0px))]'
          : 'bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]'
      }`}
    >
      {jobs.map((job) => (
        <JobProgressCard
          key={job.id}
          job={job}
          cancelling={cancellingIds.has(job.id)}
          onCancel={(id) => void cancelJob(id)}
          variant="toast"
        />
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
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                dismissToast(toast.id);
                void toast.action?.onClick();
              }}
              className="shrink-0 whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent)] transition hover:opacity-85"
            >
              {toast.action.label}
            </button>
          )}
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
