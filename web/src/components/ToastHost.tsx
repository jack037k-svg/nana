import { useLocation } from 'react-router';
import { Toast } from '@base-ui/react/toast';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { JobProgressCard } from '@/components/JobProgressCard';
import { useI18n } from '@/i18n';
import { useJobActions, useJobsList } from '@/stores/jobs';
import { toastManager, type ToastData } from '@/stores/toast';

function ToastHostViewport() {
  const { toasts, close } = Toast.useToastManager<ToastData>();
  const { jobs, cancellingIds } = useJobsList();
  const { cancelJob } = useJobActions();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const isReaderRoute = pathname.startsWith('/read/');

  const positionClass = isReaderRoute
    ? 'top-[calc(4.5rem+env(safe-area-inset-top,0px))]'
    : 'bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]';

  return (
    <Toast.Portal>
      <Toast.Viewport
        className={`pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-4 outline-none ${positionClass}`}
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

        {toasts.map((toast) => {
          const tone = toast.data?.tone ?? (toast.type === 'success' || toast.type === 'error' ? toast.type : 'info');
          const action = toast.data?.action;
          return (
            <Toast.Root
              key={toast.id}
              toast={toast}
              className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm shadow-xl data-[limited]:hidden"
            >
              {tone === 'success' && <CircleCheck className="h-4 w-4 shrink-0 text-emerald-500" />}
              {tone === 'error' && <CircleAlert className="h-4 w-4 shrink-0 text-rose-500" />}
              {tone === 'info' && <Info className="h-4 w-4 shrink-0 text-[var(--accent)]" />}
              <Toast.Title className="leading-snug" />
              {action && (
                <button
                  type="button"
                  onClick={() => {
                    close(toast.id);
                    void action.onClick();
                  }}
                  className="shrink-0 whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent)] transition hover:opacity-85"
                >
                  {action.label}
                </button>
              )}
              <Toast.Close
                className="ml-1 rounded-full p-1 text-[var(--fg-muted)] hover:bg-[var(--surface-2)]"
                aria-label={t('common.close')}
              >
                <X className="h-3.5 w-3.5" />
              </Toast.Close>
            </Toast.Root>
          );
        })}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

export function ToastHost() {
  return (
    <Toast.Provider toastManager={toastManager} limit={4}>
      <ToastHostViewport />
    </Toast.Provider>
  );
}
