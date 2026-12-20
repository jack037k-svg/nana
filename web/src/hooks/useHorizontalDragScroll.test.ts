import { describe, expect, it, vi } from 'vitest';
import {
  createHorizontalDragController,
  type HorizontalDragEventWindow,
  type HorizontalDragTarget,
} from './useHorizontalDragScroll';

function makeHarness(overrides: Partial<HorizontalDragTarget> = {}) {
  const target: HorizontalDragTarget = {
    scrollLeft: 100,
    scrollWidth: 1000,
    clientWidth: 400,
    style: { scrollSnapType: '' },
    ...overrides,
  };
  const listeners = new Map<string, Set<(ev: PointerEvent) => void>>();
  const win: HorizontalDragEventWindow = {
    addEventListener: (type, fn) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type, fn) => {
      listeners.get(type)?.delete(fn);
    },
  };
  const emit = (type: string, ev: Partial<PointerEvent>) => {
    for (const fn of listeners.get(type) ?? []) {
      fn(ev as PointerEvent);
    }
  };
  const controller = createHorizontalDragController(() => target, () => win);
  return { target, listeners, emit, controller };
}

describe('createHorizontalDragController', () => {
  it('scrolls horizontally on primary mouse drag, disables snap while dragging, and suppresses click', () => {
    vi.useFakeTimers();
    try {
      const { target, emit, controller } = makeHarness();

      controller.onPointerDown({ pointerType: 'mouse', button: 0, clientX: 200 });
      emit('pointermove', { clientX: 140 }); // dx = -60 -> scrollLeft = 100 - (-60) = 160
      expect(target.scrollLeft).toBe(160);
      expect(target.style.scrollSnapType).toBe('none');

      emit('pointerup', {});
      expect(target.style.scrollSnapType).toBe('');

      const clickEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
      controller.onClickCapture(clickEvent);
      expect(clickEvent.preventDefault).toHaveBeenCalledTimes(1);
      expect(clickEvent.stopPropagation).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(60);
      const laterClick = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
      controller.onClickCapture(laterClick);
      expect(laterClick.preventDefault).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not suppress click or scroll for tiny movements <= 6px', () => {
    const { target, emit, controller } = makeHarness();

    controller.onPointerDown({ pointerType: 'mouse', button: 0, clientX: 200 });
    emit('pointermove', { clientX: 195 }); // dx = -5
    emit('pointerup', {});

    expect(target.scrollLeft).toBe(100);
    expect(target.style.scrollSnapType).toBe('');

    const clickEvent = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    controller.onClickCapture(clickEvent);
    expect(clickEvent.preventDefault).not.toHaveBeenCalled();
    expect(clickEvent.stopPropagation).not.toHaveBeenCalled();
  });

  it('ignores touch pointers, non-primary mouse buttons, and non-overflowing containers', () => {
    const touchHarness = makeHarness();
    touchHarness.controller.onPointerDown({ pointerType: 'touch', button: 0, clientX: 200 });
    expect(touchHarness.listeners.get('pointermove')?.size ?? 0).toBe(0);

    const rightClickHarness = makeHarness();
    rightClickHarness.controller.onPointerDown({ pointerType: 'mouse', button: 2, clientX: 200 });
    expect(rightClickHarness.listeners.get('pointermove')?.size ?? 0).toBe(0);

    const fitHarness = makeHarness({ scrollWidth: 400, clientWidth: 400 });
    fitHarness.controller.onPointerDown({ pointerType: 'mouse', button: 0, clientX: 200 });
    expect(fitHarness.listeners.get('pointermove')?.size ?? 0).toBe(0);
  });

  it('prevents native dragStart ghost images', () => {
    const { controller } = makeHarness();
    const dragEvent = { preventDefault: vi.fn() };
    controller.onDragStart(dragEvent);
    expect(dragEvent.preventDefault).toHaveBeenCalledTimes(1);
  });
});
