// @vitest-environment happy-dom
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useViewportGestures } from './useViewportGestures';

interface HarnessProps {
  rtl?: boolean;
  onNext: () => void;
  onPrev: () => void;
  onToggleHud?: () => void;
}

function GestureHarness({
  rtl = true,
  onNext,
  onPrev,
  onToggleHud = vi.fn(),
}: HarnessProps) {
  const centerSlotRef = useRef<HTMLDivElement>(null);
  const { containerRef, trackRef, centerStageRef, pointerHandlers } = useViewportGestures({
    centerSlotRef,
    spreadKey: '1',
    mode: rtl ? 'single-rtl' : 'single-ltr',
    fitMode: 'contain',
    rtl,
    tapTurnEnabled: true,
    leftHasTarget: true,
    rightHasTarget: true,
    onNext,
    onPrev,
    onToggleHud,
  });

  return (
    <div ref={containerRef} data-testid="container" {...pointerHandlers}>
      <div ref={trackRef} data-testid="track">
        <div ref={centerSlotRef} data-testid="center-slot">
          <div ref={centerStageRef} data-testid="center-stage">
            <img data-testid="page-img" alt="page" />
          </div>
        </div>
      </div>
    </div>
  );
}

function createPointerEvent(
  type: string,
  init: {
    pointerId: number;
    pointerType?: string;
    clientX?: number;
    clientY?: number;
    bubbles?: boolean;
  }
): Event {
  const ev = new PointerEvent(type, {
    bubbles: init.bubbles ?? true,
    cancelable: true,
    pointerId: init.pointerId,
    pointerType: init.pointerType ?? 'touch',
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  if ((ev as PointerEvent).pointerId !== init.pointerId) {
    Object.defineProperty(ev, 'pointerId', { value: init.pointerId });
  }
  if ((ev as PointerEvent).pointerType !== (init.pointerType ?? 'touch')) {
    Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'touch' });
  }
  return ev;
}

function mockViewportGeometry(el: HTMLElement) {
  Object.defineProperty(el, 'clientWidth', { value: 400, configurable: true });
  el.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 400,
    height: 600,
    right: 400,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

describe('useViewportGestures lostpointercapture handling', () => {
  let rafCallbacks: Array<{ id: number; cb: FrameRequestCallback }>;
  let nextRafId: number;
  let nowMs: number;

  beforeEach(() => {
    rafCallbacks = [];
    nextRafId = 1;
    nowMs = 1000;

    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.push({ id, cb });
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafCallbacks = rafCallbacks.filter((entry) => entry.id !== id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function flushAllRafs() {
    let guard = 0;
    while (rafCallbacks.length > 0 && guard < 20) {
      guard += 1;
      nowMs += 200;
      const pending = rafCallbacks;
      rafCallbacks = [];
      for (const { cb } of pending) {
        cb(nowMs);
      }
    }
  }

  it('continues touch swipe on child img when lostpointercapture bubbles from the img', () => {
    const onNext = vi.fn();
    const onPrev = vi.fn();

    render(<GestureHarness rtl onNext={onNext} onPrev={onPrev} />);
    const container = screen.getByTestId('container');
    const track = screen.getByTestId('track');
    const img = screen.getByTestId('page-img');
    mockViewportGeometry(container);

    const captureSpy = vi.fn((pointerId: number) => {
      img.dispatchEvent(createPointerEvent('lostpointercapture', { pointerId, bubbles: true }));
    });
    Object.defineProperty(container, 'setPointerCapture', {
      value: captureSpy,
      configurable: true,
    });
    Object.defineProperty(container, 'hasPointerCapture', {
      value: () => false,
      configurable: true,
    });

    fireEvent(img, createPointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 200 }));
    nowMs += 20;
    fireEvent(img, createPointerEvent('pointermove', { pointerId: 1, clientX: 70, clientY: 200 }));

    expect(captureSpy).toHaveBeenCalledWith(1);
    expect(track.style.transform).toBe('translate3d(20px, 0, 0)');

    nowMs += 20;
    fireEvent(img, createPointerEvent('pointermove', { pointerId: 1, clientX: 250, clientY: 200 }));
    expect(track.style.transform).toBe('translate3d(200px, 0, 0)');

    nowMs += 20;
    fireEvent(img, createPointerEvent('pointerup', { pointerId: 1, clientX: 250, clientY: 200 }));

    act(() => {
      flushAllRafs();
    });

    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).not.toHaveBeenCalled();
  });

  it('aborts and snaps back when lostpointercapture fires directly on the container', () => {
    const onNext = vi.fn();
    const onPrev = vi.fn();

    render(<GestureHarness rtl onNext={onNext} onPrev={onPrev} />);
    const container = screen.getByTestId('container');
    const track = screen.getByTestId('track');
    const img = screen.getByTestId('page-img');
    mockViewportGeometry(container);

    Object.defineProperty(container, 'setPointerCapture', {
      value: vi.fn(),
      configurable: true,
    });
    Object.defineProperty(container, 'hasPointerCapture', {
      value: () => false,
      configurable: true,
    });

    fireEvent(img, createPointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 200 }));
    nowMs += 20;
    fireEvent(img, createPointerEvent('pointermove', { pointerId: 1, clientX: 150, clientY: 200 }));
    expect(track.style.transform).toBe('translate3d(100px, 0, 0)');

    fireEvent(container, createPointerEvent('lostpointercapture', { pointerId: 1, bubbles: true }));

    act(() => {
      flushAllRafs();
    });
    expect(track.style.transform).toBe('translate3d(0px, 0, 0)');

    nowMs += 20;
    fireEvent(img, createPointerEvent('pointermove', { pointerId: 1, clientX: 300, clientY: 200 }));
    fireEvent(img, createPointerEvent('pointerup', { pointerId: 1, clientX: 300, clientY: 200 }));

    act(() => {
      flushAllRafs();
    });

    expect(onNext).not.toHaveBeenCalled();
    expect(onPrev).not.toHaveBeenCalled();
  });

  it('preserves two-finger pinch when lostpointercapture bubbles from the child img', () => {
    const onNext = vi.fn();
    const onPrev = vi.fn();

    render(<GestureHarness rtl onNext={onNext} onPrev={onPrev} />);
    const container = screen.getByTestId('container');
    const stage = screen.getByTestId('center-stage');
    const img = screen.getByTestId('page-img');
    mockViewportGeometry(container);

    const captureSpy = vi.fn((pointerId: number) => {
      img.dispatchEvent(createPointerEvent('lostpointercapture', { pointerId, bubbles: true }));
    });
    Object.defineProperty(container, 'setPointerCapture', {
      value: captureSpy,
      configurable: true,
    });
    Object.defineProperty(container, 'hasPointerCapture', {
      value: () => false,
      configurable: true,
    });

    fireEvent(img, createPointerEvent('pointerdown', { pointerId: 1, clientX: 150, clientY: 300 }));
    fireEvent(img, createPointerEvent('pointerdown', { pointerId: 2, clientX: 250, clientY: 300 }));
    expect(captureSpy).toHaveBeenCalledWith(2);

    nowMs += 20;
    fireEvent(img, createPointerEvent('pointermove', { pointerId: 2, clientX: 350, clientY: 300 }));

    const match = stage.style.transform.match(/scale\(([^)]+)\)/);
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBeGreaterThan(1);
  });
});
