// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Archive } from '@/api/types';
import { HorizontalArchiveShelf } from './HorizontalArchiveShelf';

const sampleArchive: Archive = {
  id: 'sample-1',
  title: 'Sample Book 1',
  filename: 'sample-1.cbz',
  extension: 'cbz',
  favoritedAt: 0,
  isFavorite: false,
  isNew: true,
  lastReadTime: 0,
  pageCount: 24,
  progress: 0,
  size: 1024,
  summary: '',
  tags: [],
  tagsRaw: '',
  toc: [],
};

describe('HorizontalArchiveShelf', () => {
  it('applies full-bleed margin on section and matching scroll padding on non-preview shelves', () => {
    const { container } = render(
      <HorizontalArchiveShelf
        title="Sample Shelf"
        archives={[sampleArchive]}
        deferRender
        onOpen={vi.fn()}
        onDetails={vi.fn()}
      />
    );

    const section = container.querySelector('section');
    expect(section).toBeTruthy();
    expect(section?.classList.contains('-mx-4')).toBe(true);
    expect(section?.classList.contains('sm:mx-0')).toBe(true);
    expect(section?.style.contentVisibility).toBe('auto');

    const heading = screen.getByRole('heading', { name: 'Sample Shelf' });
    const header = heading.closest('section')?.firstElementChild;
    expect(header?.classList.contains('px-4')).toBe(true);
    expect(header?.classList.contains('sm:px-0')).toBe(true);

    const scroller = container.querySelector('div.overflow-x-auto');
    expect(scroller).toBeTruthy();
    expect(scroller?.classList.contains('px-4')).toBe(true);
    expect(scroller?.classList.contains('scroll-px-4')).toBe(true);
    expect(scroller?.classList.contains('sm:px-0.5')).toBe(true);
    expect(scroller?.classList.contains('sm:scroll-px-0.5')).toBe(true);
    expect(scroller?.classList.contains('-mx-4')).toBe(false);
  });

  it('keeps preview shelves contained without full-bleed margins or deferred content-visibility', () => {
    const { container } = render(
      <HorizontalArchiveShelf
        title="Preview Shelf"
        archives={[sampleArchive]}
        preview
        deferRender
        onOpen={vi.fn()}
        onDetails={vi.fn()}
      />
    );

    const section = container.querySelector('section');
    expect(section).toBeTruthy();
    expect(section?.classList.contains('-mx-4')).toBe(false);
    expect(section?.style.contentVisibility).toBe('');

    const heading = screen.getByRole('heading', { name: 'Preview Shelf' });
    const header = heading.closest('section')?.firstElementChild;
    expect(header?.classList.contains('px-4')).toBe(false);

    const scroller = container.querySelector('div.overflow-x-auto');
    expect(scroller).toBeTruthy();
    expect(scroller?.classList.contains('px-0.5')).toBe(true);
    expect(scroller?.classList.contains('scroll-px-0.5')).toBe(true);
    expect(scroller?.classList.contains('-mx-4')).toBe(false);
    expect(scroller?.classList.contains('scroll-px-4')).toBe(false);
  });
});
