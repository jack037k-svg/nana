// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { Archive } from '@/api/types';
import { VirtualArchiveGrid } from './VirtualArchiveGrid';

function makeArchive(id: string, title: string): Archive {
  return {
    id,
    title,
    tags: [],
    tagsRaw: '',
    summary: '',
    progress: 0,
    pageCount: 10,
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

describe('VirtualArchiveGrid', () => {
  it('keeps ResizeObserver attached across empty-to-populated transitions', async () => {
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class MockResizeObserver {
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    const noop = () => {};

    const { rerender } = render(
      <VirtualArchiveGrid archives={[]} onOpen={noop} onDetails={noop} />
    );

    expect(observeSpy).toHaveBeenCalled();
    const initialDisconnects = disconnectSpy.mock.calls.length;

    await act(async () => {
      rerender(
        <VirtualArchiveGrid
          archives={[makeArchive('arc-1', 'Sample Book One')]}
          onOpen={noop}
          onDetails={noop}
        />
      );
    });

    // Outer container stayed mounted, so ResizeObserver should not have been torn down.
    expect(disconnectSpy.mock.calls.length).toBe(initialDisconnects);
    expect(screen.queryByText(/empty/i)).toBeNull();
    vi.unstubAllGlobals();
  });
});
