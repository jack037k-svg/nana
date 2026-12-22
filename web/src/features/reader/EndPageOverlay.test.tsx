// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EndPageOverlay } from './EndPageOverlay';
import { thumbCenterPage } from '@/components/thumbStrip/thumbWindow';
import { resolveExitTarget } from './useReaderNavigation';

const emptyPreview = { titleLoading: false, pending: false };

describe('EndPageOverlay RTL order', () => {
  it('places Prev left / Next right in LTR and Next left / Prev right in RTL', () => {
    const { rerender } = render(
      <EndPageOverlay
        edge="end"
        rtl={false}
        busy={false}
        prevPreview={emptyPreview}
        nextPreview={emptyPreview}
        onPrevEpisode={vi.fn()}
        onNextEpisode={vi.fn()}
        onExit={vi.fn()}
        onDismiss={vi.fn()}
      />
    );

    const ltrButtons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(ltrButtons).toHaveLength(3);
    const prevText = ltrButtons[0];
    const nextText = ltrButtons[2];

    rerender(
      <EndPageOverlay
        edge="end"
        rtl
        busy={false}
        prevPreview={emptyPreview}
        nextPreview={emptyPreview}
        onPrevEpisode={vi.fn()}
        onNextEpisode={vi.fn()}
        onExit={vi.fn()}
        onDismiss={vi.fn()}
      />
    );

    const rtlButtons = screen.getAllByRole('button').map((b) => b.textContent);
    expect(rtlButtons[0]).toBe(nextText);
    expect(rtlButtons[2]).toBe(prevText);
    fireEvent.click(screen.getAllByRole('button')[0]);
  });
});

describe('thumbCenterPage RTL support', () => {
  it('maps visual slot indices to reversed page numbers in RTL mode', () => {
    expect(thumbCenterPage(0, 100, 100, 10, 0, false)).toBe(2);
    expect(thumbCenterPage(0, 100, 100, 10, 0, true)).toBe(9);
    expect(thumbCenterPage(900, 100, 100, 10, 0, true)).toBe(1);
  });
});

describe('resolveExitTarget', () => {
  it('falls back to home when there is no in-app router history', () => {
    window.history.replaceState({ idx: 0 }, '');
    expect(resolveExitTarget()).toBe('home');

    window.history.replaceState({ idx: 2 }, '');
    expect(resolveExitTarget()).toBe('back');
  });
});
