// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import type { TagStat } from '@/api/types';
import { SidebarNavList } from './SidebarNavList';

const sampleCategories: TagStat[] = [
  { namespace: 'category', text: 'CatAlpha', count: 10, hidden: false },
  { namespace: 'category', text: 'CatBeta', count: 4, hidden: false },
];

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderSidebar(initialEntry: string, onCloseDrawer = vi.fn()) {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <SidebarNavList
        editingNav={false}
        categoryStats={sampleCategories}
        frequentTags={[]}
        onCloseDrawer={onCloseDrawer}
      />
      <LocationProbe />
    </MemoryRouter>
  );
  return { onCloseDrawer };
}

describe('SidebarNavList category navigation', () => {
  it('switches and toggles category in-place on /favorites while preserving other query params', () => {
    const { onCloseDrawer } = renderSidebar('/favorites?category=CatAlpha&q=hero');

    const alphaBtn = screen.getByRole('button', { name: /CatAlpha/ });
    expect(alphaBtn.className).toContain('bg-[var(--accent-soft)]');

    fireEvent.click(screen.getByRole('button', { name: /CatBeta/ }));
    expect(screen.getByTestId('location').textContent).toBe('/favorites?category=CatBeta&q=hero');
    expect(onCloseDrawer).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /CatBeta/ }));
    expect(screen.getByTestId('location').textContent).toBe('/favorites?q=hero');
  });

  it('switches and clears category in-place on /artists', () => {
    renderSidebar('/artists?category=CatAlpha');

    const alphaBtn = screen.getByRole('button', { name: /CatAlpha/ });
    expect(alphaBtn.className).toContain('bg-[var(--accent-soft)]');

    fireEvent.click(alphaBtn);
    expect(screen.getByTestId('location').textContent).toBe('/artists');

    fireEvent.click(screen.getByRole('button', { name: /CatBeta/ }));
    expect(screen.getByTestId('location').textContent).toBe('/artists?category=CatBeta');
  });

  it('navigates to /?category=... when clicked from a non-category route such as /settings', () => {
    renderSidebar('/settings');

    const alphaBtn = screen.getByRole('button', { name: /CatAlpha/ });
    expect(alphaBtn.className).not.toContain('bg-[var(--accent-soft)]');

    fireEvent.click(alphaBtn);
    expect(screen.getByTestId('location').textContent).toBe('/?category=CatAlpha');
  });
});
