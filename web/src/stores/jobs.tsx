import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '@/api/client';
import { t, translateErrorMessage, type MessageKey } from '@/i18n';

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export interface TrackedJob {
  jobId: number;
  labelKey: MessageKey;
  state: 'inactive' | 'active' | 'finished' | 'failed';
  error?: string;
}

interface JobsContextValue {
  toasts: ToastItem[];
  jobs: TrackedJob[];
  notify: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: string) => void;
  trackJob: (jobId: number, labelKey: MessageKey, onDone?: () => void) => void;
}

const JobsContext = createContext<JobsContextValue | null>(null);

export function JobsProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [jobs, setJobs] = useState<TrackedJob[]>([]);
  const callbacksRef = useRef<Map<number, () => void>>(new Map());

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const trackJob = useCallback((jobId: number, labelKey: MessageKey, onDone?: () => void) => {
    if (!jobId) return;
    if (onDone) callbacksRef.current.set(jobId, onDone);
    setJobs((prev) => {
      if (prev.some((j) => j.jobId === jobId)) return prev;
      return [...prev, { jobId, labelKey, state: 'active' }];
    });
  }, []);

  useEffect(() => {
    const activeJobs = jobs.filter((j) => j.state === 'active' || j.state === 'inactive');
    if (activeJobs.length === 0) return;

    const timer = window.setInterval(async () => {
      for (const job of activeJobs) {
        try {
          const status = await api.getMinionJob(job.jobId);
          if (status.state === 'finished' || status.state === 'failed') {
            setJobs((prev) => prev.filter((j) => j.jobId !== job.jobId));
            const label = t(job.labelKey);
            if (status.state === 'finished') {
              notify(t('job.completed', { label }), 'success');
              callbacksRef.current.get(job.jobId)?.();
            } else {
              const errorText = translateErrorMessage(status.error, 'common.unknownError');
              notify(t('job.failed', { label, error: errorText }), 'error');
            }
            callbacksRef.current.delete(job.jobId);
          } else {
            setJobs((prev) => prev.map((j) => (j.jobId === job.jobId ? { ...j, state: status.state } : j)));
          }
        } catch {
          // Keep polling transiently
        }
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [jobs, notify]);

  return (
    <JobsContext.Provider value={{ toasts, jobs, notify, dismissToast, trackJob }}>
      {children}
    </JobsContext.Provider>
  );
}

export function useJobs() {
  const ctx = useContext(JobsContext);
  if (!ctx) throw new Error('useJobs must be used inside JobsProvider');
  return ctx;
}
