// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  readSavedScrollY,
  saveScrollY,
  useSessionScrollRestore,
} from './useSessionScrollRestore';

function TestScrollPage({ ready }: { ready: boolean }) {
  useSessionScrollRestore(ready);
  return <div style={{ height: 3000 }} />;
}

describe('useSessionScrollRestore', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 3000,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 800,
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      writable: true,
      value: 0,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('preserves sibling query keys in a bounded LRU map', () => {
    saveScrollY('/books?q=alpha', 420);
    saveScrollY('/books?q=beta', 880);
    expect(readSavedScrollY('/books?q=alpha')).toBe(420);
    expect(readSavedScrollY('/books?q=beta')).toBe(880);

    for (let i = 0; i < 45; i++) {
      saveScrollY(`/books?p=${i}`, i * 10);
    }
    expect(readSavedScrollY('/books?q=alpha')).toBeNull();
    expect(readSavedScrollY('/books?p=44')).toBe(440);
  });

  it('cancels pending restore retries when the user scrolls', () => {
    saveScrollY('/books?q=gamma', 650);
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      value: 900,
    });
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    render(
      <MemoryRouter initialEntries={['/books?q=gamma']}>
        <TestScrollPage ready />
      </MemoryRouter>
    );

    vi.advanceTimersByTime(50);
    window.dispatchEvent(new Event('wheel'));
    vi.advanceTimersByTime(1500);

    expect(scrollToSpy).not.toHaveBeenCalled();
  });
});
