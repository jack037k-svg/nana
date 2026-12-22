import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { JobStatus, JobTask } from '@/api/types';
import { t, translateErrorMessage } from '@/i18n';
import { formatJobSummary, getJobLabelKey } from '@/lib/jobFormat';
import { invalidateArchiveMutations, queryKeys } from '@/queries/keys';
import { clearCoverPageOverrides } from '@/stores/coverOverride';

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

export interface JobsListValue {
  jobs: JobStatus[];
  recentJobs: JobStatus[];
  cancellingIds: ReadonlySet<number>;
  isTaskRunning: (task: JobTask | string) => boolean;
}

export interface JobsStateValue extends JobsListValue {
  toasts: ToastItem[];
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

const ToastsContext = createContext<ToastItem[] | null>(null);
const JobsListContext = createContext<JobsListValue | null>(null);
const JobsActionsContext = createContext<JobsActionsValue | null>(null);

function isJobActive(state: JobStatus['state']): boolean {
  return state === 'active' || state === 'inactive';
}

function areJobListsEqual(a: readonly JobStatus[], b: readonly JobStatus[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.task !== y.task ||
      x.state !== y.state ||
      x.phase !== y.phase ||
      x.force !== y.force ||
      x.error !== y.error ||
      x.updatedAt !== y.updatedAt ||
      x.progress.processed !== y.progress.processed ||
      x.progress.total !== y.progress.total ||
      x.progress.failed !== y.progress.failed ||
      x.progress.skipped !== y.progress.skipped ||
      x.progress.missing !== y.progress.missing ||
      x.progress.errors !== y.progress.errors ||
      x.progress.updated !== y.progress.updated ||
      x.failures.length !== y.failures.length
    ) {
      return false;
    }
  }
  return true;
}

export function JobsProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [recentJobs, setRecentJobs] = useState<JobStatus[]>([]);
  const [cancellingIds, setCancellingIds] = useState<Set<number>>(() => new Set());

  const callbacksRef = useRef<Map<number, () => void>>(new Map());
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const knownActiveRef = useRef<Set<number>>(new Set());
  const optimisticPendingRef = useRef<Set<number>>(new Set());
  const syncInFlightRef = useRef(false);
  const resyncRequestedRef = useRef(false);
  const resyncNotifyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const timers = toastTimersRef.current;
    return () => {
      mountedRef.current = false;
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timerId = toastTimersRef.current.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info', options?: NotifyOptions) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const duration = options?.durationMs ?? (options?.action ? 6000 : 4500);
    setToasts((prev) => {
      const evicted = prev.length >= 4 ? prev.slice(0, prev.length - 3) : [];
      for (const old of evicted) {
        const oldTimer = toastTimersRef.current.get(old.id);
        if (oldTimer !== undefined) {
          window.clearTimeout(oldTimer);
          toastTimersRef.current.delete(old.id);
        }
      }
      return [...prev.slice(-3), { id, message, tone, action: options?.action }];
    });
    const timerId = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      if (!mountedRef.current) return;
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, duration);
    toastTimersRef.current.set(id, timerId);
  }, []);

  const invalidateForFinishedJobs = useCallback(
    async (finishedJobs: JobStatus[]) => {
      let needsArchiveMutations = false;
      let needsMissing = false;
      let needsRegenCleanup = false;
      let needsStatus = false;

      for (const job of finishedJobs) {
        if (job.task === 'regenThumbs') {
          needsRegenCleanup = true;
          needsStatus = true;
        } else if (job.task === 'libraryScan' || job.task === 'reapplyPathRules') {
          needsArchiveMutations = true;
          needsMissing = true;
        } else {
          needsStatus = true;
        }
      }

      if (needsRegenCleanup) {
        clearCoverPageOverrides();
      }

      const tasks: Promise<unknown>[] = [];
      if (needsArchiveMutations) {
        tasks.push(invalidateArchiveMutations(queryClient));
      }
      if (needsMissing) {
        tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.missingArchives }));
      }
      if (needsStatus && !needsArchiveMutations) {
        tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }));
        tasks.push(queryClient.invalidateQueries({ queryKey: queryKeys.serverInfo }));
      }
      await Promise.all(tasks);
    },
    [queryClient]
  );

  const syncJobs = useCallback(
    async (notifyTransitions: boolean) => {
      if (syncInFlightRef.current) {
        resyncRequestedRef.current = true;
        if (notifyTransitions) resyncNotifyRef.current = true;
        return;
      }

      let currentNotify = notifyTransitions;
      syncInFlightRef.current = true;

      try {
        while (mountedRef.current) {
          resyncRequestedRef.current = false;
          resyncNotifyRef.current = false;

          try {
            const res = await api.listJobs(JOBS_HISTORY_LIMIT);
            if (!mountedRef.current) return;

            const list = res.items ?? [];
            const prevActive = knownActiveRef.current;
            const nextActive = new Set<number>();
            const seenIds = new Set<number>();
            const finishedJobs: JobStatus[] = [];

            for (const job of list) {
              seenIds.add(job.id);
              optimisticPendingRef.current.delete(job.id);

              if (isJobActive(job.state)) {
                nextActive.add(job.id);
                continue;
              }
              if (prevActive.has(job.id)) {
                finishedJobs.push(job);
                if (currentNotify) {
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

            // Preserve optimistically tracked jobs that haven't appeared in the server snapshot yet.
            for (const pendingId of optimisticPendingRef.current) {
              if (!seenIds.has(pendingId)) {
                nextActive.add(pendingId);
              }
            }

            knownActiveRef.current = nextActive;
            setRecentJobs((prev) => {
              const mergedOptimistic = prev.filter(
                (j) => optimisticPendingRef.current.has(j.id) && !seenIds.has(j.id)
              );
              const next =
                mergedOptimistic.length > 0
                  ? [...mergedOptimistic, ...list].slice(0, JOBS_HISTORY_LIMIT)
                  : list;
              return areJobListsEqual(prev, next) ? prev : next;
            });

            if (finishedJobs.length > 0) {
              const finishedIds = finishedJobs.map((j) => j.id);
              setCancellingIds((prev) => {
                let changed = false;
                const next = new Set(prev);
                for (const id of finishedIds) {
                  if (next.delete(id)) changed = true;
                }
                return changed ? next : prev;
              });
              void invalidateForFinishedJobs(finishedJobs);
            }
          } catch {
            // Keep last known state transiently
          }

          if (!resyncRequestedRef.current) break;
          currentNotify = resyncNotifyRef.current;
        }
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [invalidateForFinishedJobs, notify]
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
    let timer: number | null = null;

    const startPolling = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void syncJobs(true);
        }
      }, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        void syncJobs(true);
        startPolling();
      }
    };

    if (!document.hidden) {
      startPolling();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeJobs.length, syncJobs]);

  const trackJob = useCallback(
    (jobId: number, task: JobTask, onDone?: () => void) => {
      if (!jobId) return;

      if (onDone) callbacksRef.current.set(jobId, onDone);
      knownActiveRef.current.add(jobId);
      optimisticPendingRef.current.add(jobId);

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
    [syncJobs]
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

  const jobsListValue = useMemo<JobsListValue>(
    () => ({
      jobs: activeJobs,
      recentJobs,
      cancellingIds,
      isTaskRunning,
    }),
    [activeJobs, recentJobs, cancellingIds, isTaskRunning]
  );

  return (
    <JobsActionsContext.Provider value={actionsValue}>
      <JobsListContext.Provider value={jobsListValue}>
        <ToastsContext.Provider value={toasts}>{children}</ToastsContext.Provider>
      </JobsListContext.Provider>
    </JobsActionsContext.Provider>
  );
}

/** Stable job & toast action dispatchers (does not re-render on toast or polling updates). */
export function useJobActions(): JobsActionsValue {
  const ctx = useContext(JobsActionsContext);
  if (!ctx) throw new Error('useJobActions must be used within JobsProvider');
  return ctx;
}

/** Live toast notifications only (does not re-render on job polling updates). */
export function useToasts(): ToastItem[] {
  const ctx = useContext(ToastsContext);
  if (!ctx) throw new Error('useToasts must be used within JobsProvider');
  return ctx;
}

/** Live job list state only (does not re-render on toast additions/dismissals). */
export function useJobsList(): JobsListValue {
  const ctx = useContext(JobsListContext);
  if (!ctx) throw new Error('useJobsList must be used within JobsProvider');
  return ctx;
}

/** Live jobs + toasts state. */
export function useJobsState(): JobsStateValue {
  const jobsList = useJobsList();
  const toasts = useToasts();
  return useMemo(() => ({ ...jobsList, toasts }), [jobsList, toasts]);
}

/** Combined state + actions convenience hook for components that display live job/toast state. */
export function useJobs(): JobsStateValue & JobsActionsValue {
  const state = useJobsState();
  const actions = useJobActions();
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}
