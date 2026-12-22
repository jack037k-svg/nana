// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import type { Archive } from '@/api/types';

const apiMocks = vi.hoisted(() => ({
  updateProgress: vi.fn(async () => ({})),
  updateProgressKeepalive: vi.fn(),
  setIsNew: vi.fn(async () => ({})),
}));

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client');
  return {
    ...actual,
    api: {
      ...actual.api,
      updateProgress: apiMocks.updateProgress,
      updateProgressKeepalive: apiMocks.updateProgressKeepalive,
      setIsNew: apiMocks.setIsNew,
    },
  };
});

import { useReaderProgress } from './useReaderProgress';

function makeArchive(id: string, progress = 1): Archive {
  return {
    id,
    title: 'Sample Archive',
    tags: [],
    tagsRaw: '',
    summary: '',
    progress,
    pageCount: 20,
    size: 1024,
    isNew: false,
    isFavorite: false,
    favoritedAt: 0,
    lastReadTime: 0,
    extension: 'cbz',
    filename: `${id}.cbz`,
    toc: [],
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('useReaderProgress', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiMocks.updateProgress.mockClear();
    apiMocks.updateProgressKeepalive.mockClear();
    apiMocks.setIsNew.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not reset debounce when visiblePages is a new array with the same reported page', async () => {
    const archive = makeArchive('arc-1', 1);
    const onHydratePage = vi.fn();

    const { rerender } = renderHook(
      ({ currentPage, visiblePages }) =>
        useReaderProgress({
          archiveId: 'arc-1',
          archive,
          totalPages: 20,
          currentPage,
          visiblePages,
          onHydratePage,
        }),
      {
        wrapper: createWrapper(),
        initialProps: { currentPage: 1, visiblePages: [1] },
      }
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Move to page 4 (starts 500ms debounce).
    rerender({ currentPage: 4, visiblePages: [4] });
    vi.advanceTimersByTime(300);

    // New array reference carrying the same trailing page 4 must NOT reset timer.
    rerender({ currentPage: 4, visiblePages: [3, 4] });
    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
    });

    expect(apiMocks.updateProgress).toHaveBeenCalledTimes(1);
    expect(apiMocks.updateProgress).toHaveBeenCalledWith('arc-1', 4);
  });

  it('flushes pending progress via keepalive on unmount, pagehide, and visibilitychange', async () => {
    const archive = makeArchive('arc-2', 1);
    const onHydratePage = vi.fn();

    const { rerender, unmount } = renderHook(
      ({ currentPage, visiblePages }) =>
        useReaderProgress({
          archiveId: 'arc-2',
          archive,
          totalPages: 20,
          currentPage,
          visiblePages,
          onHydratePage,
        }),
      {
        wrapper: createWrapper(),
        initialProps: { currentPage: 1, visiblePages: [1] },
      }
    );

    await act(async () => {
      await Promise.resolve();
    });

    // pagehide flush
    rerender({ currentPage: 5, visiblePages: [5] });
    window.dispatchEvent(new Event('pagehide'));
    expect(apiMocks.updateProgressKeepalive).toHaveBeenCalledWith('arc-2', 5);

    // visibilitychange hidden flush
    apiMocks.updateProgressKeepalive.mockClear();
    rerender({ currentPage: 7, visiblePages: [7] });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(apiMocks.updateProgressKeepalive).toHaveBeenCalledWith('arc-2', 7);

    // unmount flush
    apiMocks.updateProgressKeepalive.mockClear();
    rerender({ currentPage: 9, visiblePages: [9] });
    unmount();
    expect(apiMocks.updateProgressKeepalive).toHaveBeenCalledWith('arc-2', 9);
  });
});
