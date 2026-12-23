// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { JobsProvider } from '@/stores/jobs';

const apiMocks = vi.hoisted(() => ({
  uploadArchive: vi.fn(),
  getTagStats: vi.fn(async () => []),
  listJobs: vi.fn(async () => ({ items: [], total: 0 })),
}));

vi.mock('@/api/client', async () => {
  const actual = await vi.importActual<typeof import('@/api/client')>('@/api/client');
  return {
    ...actual,
    api: {
      ...actual.api,
      uploadArchive: apiMocks.uploadArchive,
      getTagStats: apiMocks.getTagStats,
      listJobs: apiMocks.listJobs,
    },
  };
});

import { UploadModal } from './UploadModal';

function renderModal(open = true, onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <JobsProvider>
        <UploadModal open={open} onClose={onClose} />
      </JobsProvider>
    </QueryClientProvider>
  );
}

describe('UploadModal', () => {
  beforeEach(() => {
    apiMocks.uploadArchive.mockReset();
    apiMocks.getTagStats.mockClear();
  });

  it('uses unique item IDs when removing earlier queued files and resets file input value', () => {
    const { baseElement } = renderModal();
    const input = baseElement.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();

    const fileA = new File(['aaa'], 'book-a.cbz', { type: 'application/vnd.comicbook+zip' });
    const fileB = new File(['bbb'], 'book-b.cbz', { type: 'application/vnd.comicbook+zip' });
    const fileC = new File(['ccc'], 'book-c.cbz', { type: 'application/vnd.comicbook+zip' });

    fireEvent.change(input, { target: { files: [fileA, fileB, fileC] } });
    expect(input.value).toBe('');
    expect(screen.getByText('book-a.cbz')).toBeTruthy();
    expect(screen.getByText('book-b.cbz')).toBeTruthy();
    expect(screen.getByText('book-c.cbz')).toBeTruthy();

    // Remove the first item; B and C stay intact.
    const deleteButtons = screen.getAllByRole('button', { name: /delete/i });
    fireEvent.click(deleteButtons[0]);
    expect(screen.queryByText('book-a.cbz')).toBeNull();
    expect(screen.getByText('book-b.cbz')).toBeTruthy();
    expect(screen.getByText('book-c.cbz')).toBeTruthy();
  });

  it('aborts in-flight upload on cancel and unmount', async () => {
    let capturedSignal: AbortSignal | undefined;
    apiMocks.uploadArchive.mockImplementation(
      (_file: File, _opts: unknown, _onProgress: unknown, signal?: AbortSignal) => {
        capturedSignal = signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      }
    );

    const { baseElement, unmount } = renderModal();
    const input = baseElement.querySelector('input[type="file"]') as HTMLInputElement;
    const fileA = new File(['aaa'], 'book-a.cbz', { type: 'application/vnd.comicbook+zip' });
    fireEvent.change(input, { target: { files: [fileA] } });

    const startBtn = screen.getByRole('button', { name: /upload/i });
    await act(async () => {
      fireEvent.click(startBtn);
      await Promise.resolve();
    });

    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    const cancelBtn = screen.getByRole('button', { name: /cancel/i });
    await act(async () => {
      fireEvent.click(cancelBtn);
      await Promise.resolve();
    });

    expect(capturedSignal?.aborted).toBe(true);
    unmount();
  });
});
