// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import type { JobStatus } from '@/api/types';
import { getCoverPageOverride, setCoverPageOverride, clearCoverPageOverrides } from '@/stores/coverOverride';

const apiMocks = vi.hoisted(() => ({
  listJobs: vi.fn(),
  cancelJob: vi.fn(),
}));

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client');
  return {
    ...actual,
    api: {
      ...actual.api,
      listJobs: apiMocks.listJobs,
      cancelJob: apiMocks.cancelJob,
    },
  };
});

import { JobsProvider, useJobs } from './jobs';

function makeJob(overrides: Partial<JobStatus> & { id: number; task: JobStatus['task'] }): JobStatus {
  return {
    state: 'active',
    phase: '',
    progress: { processed: 0, total: 10, failed: 0, skipped: 0, missing: 0, errors: 0, updated: 0 },
    failures: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <JobsProvider>{children}</JobsProvider>
    </QueryClientProvider>
  );
}

describe('JobsProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiMocks.listJobs.mockReset();
    apiMocks.cancelJob.mockReset();
    clearCoverPageOverrides();
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearCoverPageOverrides();
  });

  it('triggers a follow-up resync when trackJob runs during an in-flight syncJobs', async () => {
    let resolveFirst!: (val: { items: JobStatus[]; total: number }) => void;
    apiMocks.listJobs
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockResolvedValue({
        items: [makeJob({ id: 42, task: 'libraryScan', state: 'active' })],
        total: 1,
      });

    const { result } = renderHook(() => useJobs(), { wrapper: createWrapper() });

    let refreshPromise!: Promise<void>;
    act(() => {
      refreshPromise = result.current.refreshJobs();
    });

    // While the first listJobs request is still pending, track a newly created job.
    act(() => {
      result.current.trackJob(42, 'libraryScan');
    });

    await act(async () => {
      resolveFirst({ items: [], total: 0 });
      await refreshPromise;
      await Promise.resolve();
    });

    expect(apiMocks.listJobs).toHaveBeenCalledTimes(2);
    expect(result.current.jobs.some((j) => j.id === 42)).toBe(true);
  });

  it('clears cover page overrides when a regenThumbs job finishes', async () => {
    setCoverPageOverride('arc-sample-1', 3);
    expect(getCoverPageOverride('arc-sample-1')).toBe(3);

    apiMocks.listJobs
      .mockResolvedValueOnce({
        items: [makeJob({ id: 7, task: 'regenThumbs', state: 'active' })],
        total: 1,
      })
      .mockResolvedValueOnce({
        items: [makeJob({ id: 7, task: 'regenThumbs', state: 'finished' })],
        total: 1,
      });

    const { result } = renderHook(() => useJobs(), { wrapper: createWrapper() });

    await act(async () => {
      result.current.trackJob(7, 'regenThumbs');
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.refreshJobs();
      await Promise.resolve();
    });

    expect(getCoverPageOverride('arc-sample-1')).toBeUndefined();
  });

  it('clears toast timers on dismiss and pauses polling while document is hidden', async () => {
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    let hidden = true;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });

    apiMocks.listJobs.mockResolvedValue({
      items: [makeJob({ id: 9, task: 'libraryScan', state: 'active' })],
      total: 1,
    });

    const { result, unmount } = renderHook(() => useJobs(), { wrapper: createWrapper() });

    act(() => {
      result.current.notify('Hello world', 'info', { durationMs: 5000 });
    });
    expect(result.current.toasts).toHaveLength(1);
    const toastId = result.current.toasts[0].id;

    act(() => {
      result.current.dismissToast(toastId);
    });
    expect(clearTimeoutSpy).toHaveBeenCalled();
    expect(result.current.toasts).toHaveLength(0);

    await act(async () => {
      result.current.trackJob(9, 'libraryScan');
      vi.advanceTimersByTime(1000); // Drain the one-shot initial idle sync timer.
      await Promise.resolve();
    });

    const callsBeforeWait = apiMocks.listJobs.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    // Polling is paused while document is hidden.
    expect(apiMocks.listJobs.mock.calls.length).toBe(callsBeforeWait);

    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(apiMocks.listJobs.mock.calls.length).toBeGreaterThan(callsBeforeWait);

    unmount();
  });
});
