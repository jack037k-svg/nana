import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { JobStatus, JobTask } from '@/api/types';
import { t, translateErrorMessage } from '@/i18n';
import { formatJobSummary, getJobLabelKey } from '@/lib/jobFormat';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  action?: ToastAction;
}

export interface NotifyOptions {
  action?: ToastAction;
  durationMs?: number;
}

export interface JobsStateValue {
  toasts: ToastItem[];
  jobs: JobStatus[];
  recentJobs: JobStatus[];
  cancellingIds: ReadonlySet<number>;
  isTaskRunning: (task: JobTask | string) => boolean;
}

export interface JobsActionsValue {
  notify: (message: string, tone?: ToastItem['tone'], options?: NotifyOptions) => void;
  dismissToast: (id: string) => void;
  trackJob: (jobId: number, task: JobTask, onDone?: () => void) => void;
  cancelJob: (jobId: number) => Promise<void>;
  refreshJobs: () => Promise<void>;
}

const JOBS_HISTORY_LIMIT = 20;
const POLL_INTERVAL_MS = 1200;

const JobsStateContext = createContext<JobsStateValue | null>(null);
const JobsActionsContext = createContext<JobsActionsValue | null>(null);

function isJobActive(state: JobStatus['state']): boolean {
  return state === 'active' || state === 'inactive';
}

export function JobsProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [recentJobs, setRecentJobs] = useState<JobStatus[]>([]);
  const [cancellingIds, setCancellingIds] = useState<Set<number>>(() => new Set());

  const callbacksRef = useRef<Map<number, () => void>>(new Map());
  const knownActiveRef = useRef<Set<number>>(new Set());
  const syncInFlightRef = useRef(false);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info', options?: NotifyOptions) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const duration = options?.durationMs ?? (options?.action ? 6000 : 4500);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone, action: options?.action }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, duration);
  }, []);

  const syncJobs = useCallback(
    async (notifyTransitions: boolean) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      try {
        const res = await api.listJobs(JOBS_HISTORY_LIMIT);
        const list = res.items ?? [];
        const prevActive = knownActiveRef.current;
        const nextActive = new Set<number>();
        const finishedIds: number[] = [];

        for (const job of list) {
          if (isJobActive(job.state)) {
            nextActive.add(job.id);
            continue;
          }
          if (prevActive.has(job.id)) {
            finishedIds.push(job.id);
            if (notifyTransitions) {
              const label = t(getJobLabelKey(job.task, job.force));
              if (job.state === 'finished') {
                const summary = formatJobSummary(job.task, job.progress);
                notify(
                  summary
                    ? t('job.completedWithSummary', { label, summary })
                    : t('job.completed', { label }),
                  'success'
                );
              } else if (job.state === 'cancelled') {
                notify(t('job.cancelled', { label }), 'info');
              } else {
                const errorText = translateErrorMessage(job.error, 'common.unknownError');
                notify(t('job.failed', { label, error: errorText }), 'error');
              }
            }

            const cb = callbacksRef.current.get(job.id);
            if (cb) {
              if (job.state === 'finished' || job.state === 'cancelled') {
                cb();
              }
              callbacksRef.current.delete(job.id);
            }
          }
        }

        knownActiveRef.current = nextActive;
        setRecentJobs(list);

        if (finishedIds.length > 0) {
          setCancellingIds((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const id of finishedIds) {
              if (next.delete(id)) changed = true;
            }
            return changed ? next : prev;
          });
          void queryClient.invalidateQueries();
        }
      } catch {
        // Keep last known state transiently
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [notify, queryClient]
  );

  const refreshJobs = useCallback(async () => {
    await syncJobs(true);
  }, [syncJobs]);

  useEffect(() => {
    const run = () => {
      void syncJobs(false);
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(run, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(run, 800);
    return () => window.clearTimeout(timer);
  }, [syncJobs]);

  const activeJobs = useMemo(
    () => recentJobs.filter((j) => isJobActive(j.state)),
    [recentJobs]
  );

  useEffect(() => {
    if (activeJobs.length === 0) return;
    const timer = window.setInterval(() => {
      void syncJobs(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [activeJobs.length, syncJobs]);

  const trackJob = useCallback(
    (jobId: number, task: JobTask, onDone?: () => void) => {
      if (!jobId) return;

      if (onDone) callbacksRef.current.set(jobId, onDone);
      knownActiveRef.current.add(jobId);

      const now = Math.floor(Date.now() / 1000);
      setRecentJobs((prev) => {
        if (prev.some((j) => j.id === jobId)) return prev;
        const optimistic: JobStatus = {
          id: jobId,
          task,
          state: 'active',
          phase: '',
          progress: { processed: 0, total: 0, failed: 0, skipped: 0, missing: 0, errors: 0, updated: 0 },
          failures: [],
          createdAt: now,
          updatedAt: now,
        };
        return [optimistic, ...prev].slice(0, JOBS_HISTORY_LIMIT);
      });

      void syncJobs(true);
    },
    [notify, syncJobs]
  );

  const cancelJob = useCallback(
    async (jobId: number) => {
      setCancellingIds((prev) => {
        const next = new Set(prev);
        next.add(jobId);
        return next;
      });
      try {
        await api.cancelJob(jobId);
        await syncJobs(true);
      } catch (err) {
        setCancellingIds((prev) => {
          const next = new Set(prev);
          next.delete(jobId);
          return next;
        });
        notify(translateErrorMessage(err, 'job.cancelFailed'), 'error');
        await syncJobs(true);
      }
    },
    [notify, syncJobs]
  );

  const isTaskRunning = useCallback(
    (task: JobTask | string) => activeJobs.some((j) => j.task === task),
    [activeJobs]
  );

  const actionsValue = useMemo<JobsActionsValue>(
    () => ({
      notify,
      dismissToast,
      trackJob,
      cancelJob,
      refreshJobs,
    }),
    [notify, dismissToast, trackJob, cancelJob, refreshJobs]
  );

  const stateValue = useMemo<JobsStateValue>(
    () => ({
      toasts,
      jobs: activeJobs,
      recentJobs,
      cancellingIds,
      isTaskRunning,
    }),
    [toasts, activeJobs, recentJobs, cancellingIds, isTaskRunning]
  );

  return (
    <JobsActionsContext.Provider value={actionsValue}>
      <JobsStateContext.Provider value={stateValue}>{children}</JobsStateContext.Provider>
    </JobsActionsContext.Provider>
  );
}

/** Stable job & toast action dispatchers (does not re-render on toast or polling updates). */
export function useJobActions(): JobsActionsValue {
  const ctx = useContext(JobsActionsContext);
  if (!ctx) throw new Error('useJobActions must be used within JobsProvider');
  return ctx;
}

/** Live jobs/toasts state (re-renders on toast or polling updates). */
export function useJobsState(): JobsStateValue {
  const ctx = useContext(JobsStateContext);
  if (!ctx) throw new Error('useJobsState must be used within JobsProvider');
  return ctx;
}

/** Combined state + actions convenience hook for components that display live job/toast state. */
export function useJobs(): JobsStateValue & JobsActionsValue {
  const state = useJobsState();
  const actions = useJobActions();
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}
