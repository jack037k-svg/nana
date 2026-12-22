// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LibrarySortHeader } from './LibrarySortHeader';
import type { LibraryFilterState } from './useLibrarySearch';

const baseFilter: LibraryFilterState = {
  filter: '',
  sortby: 'lastread',
  order: 'desc',
  newonly: false,
  favoriteonly: false,
  untaggedonly: false,
  hidecompleted: false,
  includehiddentags: false,
};

describe('LibrarySortHeader', () => {
  it('shows sort controls by default and hides them when hideSort is true', () => {
    const { rerender } = render(
      <LibrarySortHeader
        heading="All Books"
        filterState={baseFilter}
        isRandomSort={false}
        isRefetching={false}
        onChangeFilter={vi.fn()}
        onRerollRandom={vi.fn()}
      />
    );

    expect(screen.getByRole('group')).toBeTruthy();

    rerender(
      <LibrarySortHeader
        heading="History"
        filterState={baseFilter}
        isRandomSort={false}
        isRefetching={false}
        hideSort
        onChangeFilter={vi.fn()}
        onRerollRandom={vi.fn()}
      />
    );

    expect(screen.queryByRole('group')).toBeNull();
    // View mode toggle button stays available.
    expect(screen.getByRole('button')).toBeTruthy();
  });
});
