// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { VerticalReader } from './VerticalReader';

const SAMPLE_PAGES = [
  { index: 1, path: '001.jpg', url: '/api/v1/archives/demo/page?path=001.jpg' },
  { index: 2, path: '002.jpg', url: '/api/v1/archives/demo/page?path=002.jpg' },
];

const SAMPLE_DIMENSIONS = {
  1: { width: 800, height: 1200 },
  2: { width: 800, height: 1200 },
};

function createWheelEvent(init: {
  ctrlKey?: boolean;
  deltaY?: number;
  clientX?: number;
  clientY?: number;
}): WheelEvent {
  const ev = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaY: init.deltaY ?? 0,
  });
  Object.defineProperties(ev, {
    ctrlKey: { value: init.ctrlKey ?? false },
    clientX: { value: init.clientX ?? 0 },
    clientY: { value: init.clientY ?? 0 },
  });
  return ev;
}

function createMousePointerEvent(
  type: string,
  init: { pointerId: number; clientX: number; clientY: number }
): PointerEvent {
  const ev = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: init.clientX,
    clientY: init.clientY,
  });
  Object.defineProperties(ev, {
    pointerId: { value: init.pointerId },
    pointerType: { value: 'mouse' },
    button: { value: 0 },
  });
  return ev;
}

describe('VerticalReader Ctrl+wheel zoom', () => {
  const OriginalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        if (target instanceof HTMLElement && !target.dataset.resizeKey) {
          if (target.hasAttribute('tabindex')) {
            Object.defineProperty(target, 'clientHeight', { value: 800, configurable: true });
            Object.defineProperty(target, 'clientWidth', { value: 600, configurable: true });
          } else {
            Object.defineProperty(target, 'clientWidth', { value: 600, configurable: true });
          }
          this.cb(
            [
              {
                target,
                contentRect: {
                  width: 600,
                  height: 800,
                  top: 0,
                  left: 0,
                  right: 600,
                  bottom: 800,
                  x: 0,
                  y: 0,
                  toJSON: () => ({}),
                },
                borderBoxSize: [{ blockSize: 800, inlineSize: 600 }],
              } as unknown as ResizeObserverEntry,
            ],
            this
          );
        }
      }
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = OriginalResizeObserver;
    vi.restoreAllMocks();
  });

  function setupMetrics(scroller: HTMLElement) {
    Object.defineProperty(scroller, 'clientHeight', { value: 800, configurable: true });
    Object.defineProperty(scroller, 'clientWidth', { value: 600, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 2400, configurable: true });
    Object.defineProperty(scroller, 'scrollWidth', { value: 1200, configurable: true });
    scroller.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 600,
      height: 800,
      right: 600,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const probeInner = scroller.firstElementChild?.firstElementChild as HTMLElement | null;
    if (probeInner) {
      Object.defineProperty(probeInner, 'clientWidth', { value: 600, configurable: true });
    }
  }

  it('prevents default, scales image, enables horizontal overflow, and avoids boundary triggers on Ctrl+wheel', () => {
    const onReachStart = vi.fn();
    const onReachEnd = vi.fn();
    const onZoomPercentChange = vi.fn();

    const { container } = render(
      <VerticalReader
        pages={SAMPLE_PAGES}
        currentPage={1}
        gapless={false}
        fitMode="contain"
        dimensions={SAMPLE_DIMENSIONS}
        preloadBehind={2}
        preloadAhead={2}
        jumpNonce={0}
        tapTurnEnabled
        verticalTapDirection="vertical"
        keyboardEnabled
        autoScrollActive={false}
        autoScrollSpeed={60}
        onPageChange={vi.fn()}
        onPageDimensions={vi.fn()}
        onToggleHud={vi.fn()}
        onReachStart={onReachStart}
        onReachEnd={onReachEnd}
        onZoomPercentChange={onZoomPercentChange}
      />
    );

    const scroller = container.firstElementChild as HTMLElement;
    setupMetrics(scroller);
    scroller.scrollTop = 0;

    // Trigger Ctrl+wheel up at scrollTop === 0 (should NOT fire onReachStart)
    const wheelUp = createWheelEvent({
      ctrlKey: true,
      deltaY: -180,
      clientX: 300,
      clientY: 200,
    });
    act(() => {
      scroller.dispatchEvent(wheelUp);
    });

    expect(wheelUp.defaultPrevented).toBe(true);
    expect(onReachStart).not.toHaveBeenCalled();
    expect(onReachEnd).not.toHaveBeenCalled();
    expect(scroller.className).toContain('overflow-x-auto');
    expect(onZoomPercentChange).toHaveBeenCalled();
    const latestPercent = onZoomPercentChange.mock.calls.at(-1)?.[0];
    expect(latestPercent).toBeGreaterThan(100);

    const img = container.querySelector('img') as HTMLImageElement;
    expect(img.style.maxWidth).toBe('none');
    expect(img.style.maxHeight).toBe('none');
    expect(parseFloat(img.style.width)).toBeGreaterThan(533);
    expect(parseFloat(img.style.height)).toBeGreaterThan(800);
  });

  it('pans scrollLeft and scrollTop on mouse drag while zoomed without toggling HUD', () => {
    const onToggleHud = vi.fn();
    const onZoomPercentChange = vi.fn();

    const { container } = render(
      <VerticalReader
        pages={SAMPLE_PAGES}
        currentPage={1}
        gapless={false}
        fitMode="width"
        dimensions={SAMPLE_DIMENSIONS}
        preloadBehind={2}
        preloadAhead={2}
        jumpNonce={0}
        tapTurnEnabled
        verticalTapDirection="vertical"
        keyboardEnabled
        autoScrollActive={false}
        autoScrollSpeed={60}
        onPageChange={vi.fn()}
        onPageDimensions={vi.fn()}
        onToggleHud={onToggleHud}
        onReachStart={vi.fn()}
        onReachEnd={vi.fn()}
        onZoomPercentChange={onZoomPercentChange}
      />
    );

    const scroller = container.firstElementChild as HTMLElement;
    setupMetrics(scroller);

    act(() => {
      scroller.dispatchEvent(
        createWheelEvent({
          ctrlKey: true,
          deltaY: -200,
          clientX: 300,
          clientY: 200,
        })
      );
    });

    scroller.scrollLeft = 100;
    scroller.scrollTop = 100;

    fireEvent(scroller, createMousePointerEvent('pointerdown', { pointerId: 1, clientX: 200, clientY: 200 }));
    fireEvent(scroller, createMousePointerEvent('pointermove', { pointerId: 1, clientX: 140, clientY: 160 }));
    fireEvent(scroller, createMousePointerEvent('pointerup', { pointerId: 1, clientX: 140, clientY: 160 }));

    expect(scroller.scrollLeft).toBe(160);
    expect(scroller.scrollTop).toBe(140);
    expect(onToggleHud).not.toHaveBeenCalled();
  });

  it('resets zoom to 100% when zoomResetNonce increments', () => {
    const onZoomPercentChange = vi.fn();

    const baseProps = {
      pages: SAMPLE_PAGES,
      currentPage: 1,
      gapless: false,
      fitMode: 'width' as const,
      dimensions: SAMPLE_DIMENSIONS,
      preloadBehind: 2,
      preloadAhead: 2,
      jumpNonce: 0,
      tapTurnEnabled: true,
      verticalTapDirection: 'vertical' as const,
      keyboardEnabled: true,
      autoScrollActive: false,
      autoScrollSpeed: 60,
      onPageChange: vi.fn(),
      onPageDimensions: vi.fn(),
      onToggleHud: vi.fn(),
      onReachStart: vi.fn(),
      onReachEnd: vi.fn(),
      onZoomPercentChange,
    };

    const { container, rerender } = render(<VerticalReader {...baseProps} zoomResetNonce={0} />);
    const scroller = container.firstElementChild as HTMLElement;
    setupMetrics(scroller);

    act(() => {
      scroller.dispatchEvent(
        createWheelEvent({
          ctrlKey: true,
          deltaY: -200,
          clientX: 300,
          clientY: 200,
        })
      );
    });
    expect(onZoomPercentChange.mock.calls.at(-1)?.[0]).toBeGreaterThan(100);

    rerender(<VerticalReader {...baseProps} zoomResetNonce={1} />);
    expect(onZoomPercentChange).toHaveBeenLastCalledWith(100);
    expect(scroller.className).toContain('overflow-x-hidden');
  });
});
