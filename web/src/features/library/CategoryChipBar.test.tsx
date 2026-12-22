// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { TagStat } from '@/api/types';
import { CategoryChipBar } from './CategoryChipBar';

const sampleCategories: TagStat[] = [
  { namespace: 'category', text: 'CatAlpha', count: 12, hidden: false },
  { namespace: 'category', text: 'CatBeta', count: 5, hidden: false },
];

describe('CategoryChipBar', () => {
  it('shows counts by default and hides them when showCount is false', () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <CategoryChipBar categories={sampleCategories} activeCategory="CatAlpha" onSelect={onSelect} />
    );

    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();

    rerender(
      <CategoryChipBar
        categories={sampleCategories}
        activeCategory="CatAlpha"
        onSelect={onSelect}
        showCount={false}
      />
    );

    expect(screen.queryByText('12')).toBeNull();
    expect(screen.queryByText('5')).toBeNull();
    expect(screen.getByText('CatAlpha')).toBeTruthy();
    expect(screen.getByText('CatBeta')).toBeTruthy();
  });

  it('toggles selected category off when clicked again and selects other categories', () => {
    const onSelect = vi.fn();
    render(
      <CategoryChipBar
        categories={sampleCategories}
        activeCategory="CatAlpha"
        onSelect={onSelect}
        showCount={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'CatAlpha' }));
    expect(onSelect).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getByRole('button', { name: 'CatBeta' }));
    expect(onSelect).toHaveBeenCalledWith('CatBeta');
  });
});
