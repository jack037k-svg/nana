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
  zoomDisabled?: boolean;
  zoomResetNonce?: number;
  onZoomPercentChange?: (percent: number) => void;
}

function GestureHarness({
  rtl = true,
  onNext,
  onPrev,
  onToggleHud = vi.fn(),
  zoomDisabled = false,
  zoomResetNonce = 0,
  onZoomPercentChange,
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
    zoomDisabled,
    zoomResetNonce,
    onZoomPercentChange,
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

function createWheelEvent(init: {
  ctrlKey?: boolean;
  shiftKey?: boolean;
  deltaX?: number;
  deltaY?: number;
  deltaMode?: number;
  clientX?: number;
  clientY?: number;
}): WheelEvent {
  const ev = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaX: init.deltaX ?? 0,
    deltaY: init.deltaY ?? 0,
    deltaMode: init.deltaMode ?? 0,
  });
  Object.defineProperties(ev, {
    ctrlKey: { value: init.ctrlKey ?? false },
    shiftKey: { value: init.shiftKey ?? false },
    clientX: { value: init.clientX ?? 0 },
    clientY: { value: init.clientY ?? 0 },
  });
  return ev;
}

describe('useViewportGestures Ctrl+wheel zoom and panning', () => {
  it('zooms anchored at cursor on Ctrl+wheel, reports percent, and snaps back to 100%', () => {
    const onZoomPercentChange = vi.fn();
    render(
      <GestureHarness
        onNext={vi.fn()}
        onPrev={vi.fn()}
        onZoomPercentChange={onZoomPercentChange}
      />
    );
    const container = screen.getByTestId('container');
    const stage = screen.getByTestId('center-stage');
    mockViewportGeometry(container);

    const zoomInEvent = createWheelEvent({
      ctrlKey: true,
      deltaY: -120,
      clientX: 300,
      clientY: 300,
    });
    container.dispatchEvent(zoomInEvent);

    expect(zoomInEvent.defaultPrevented).toBe(true);
    const matchIn = stage.style.transform.match(/translate3d\(([^,]+)px,\s*([^,]+)px,\s*0\)\s*scale\(([^)]+)\)/);
    expect(matchIn).not.toBeNull();
    expect(Number(matchIn?.[1])).toBeLessThan(0);
    expect(Number(matchIn?.[3])).toBeGreaterThan(1.1);
    expect(container.style.cursor).toBe('grab');
    expect(onZoomPercentChange).toHaveBeenCalledWith(Math.round(Number(matchIn?.[3]) * 100));

    // Zoom back out past 1.0x threshold
    const zoomOutEvent = createWheelEvent({
      ctrlKey: true,
      deltaY: 200,
      clientX: 200,
      clientY: 300,
    });
    container.dispatchEvent(zoomOutEvent);
    expect(zoomOutEvent.defaultPrevented).toBe(true);
    expect(stage.style.transform).toBe('');
    expect(container.style.cursor).toBe('');
    expect(onZoomPercentChange).toHaveBeenLastCalledWith(100);
  });

  it('pans vertically on normal wheel and horizontally on Shift+wheel while zoomed', () => {
    render(<GestureHarness onNext={vi.fn()} onPrev={vi.fn()} />);
    const container = screen.getByTestId('container');
    const stage = screen.getByTestId('center-stage');
    mockViewportGeometry(container);

    // Zoom in at center
    container.dispatchEvent(
      createWheelEvent({
        ctrlKey: true,
        deltaY: -240,
        clientX: 200,
        clientY: 300,
      })
    );

    const panY = createWheelEvent({ deltaY: 50 });
    container.dispatchEvent(panY);
    expect(panY.defaultPrevented).toBe(true);
    let m = stage.style.transform.match(/translate3d\(([^,]+)px,\s*([^,]+)px,\s*0\)/);
    expect(Number(m?.[1])).toBe(0);
    expect(Number(m?.[2])).toBeCloseTo(-50);

    const panX = createWheelEvent({ shiftKey: true, deltaY: 40 });
    container.dispatchEvent(panX);
    expect(panX.defaultPrevented).toBe(true);
    m = stage.style.transform.match(/translate3d\(([^,]+)px,\s*([^,]+)px,\s*0\)/);
    expect(Number(m?.[1])).toBeCloseTo(-40);
    expect(Number(m?.[2])).toBeCloseTo(-50);
  });

  it('ignores Ctrl+wheel when zoomDisabled is true', () => {
    const onZoomPercentChange = vi.fn();
    render(
      <GestureHarness
        onNext={vi.fn()}
        onPrev={vi.fn()}
        zoomDisabled
        onZoomPercentChange={onZoomPercentChange}
      />
    );
    const container = screen.getByTestId('container');
    const stage = screen.getByTestId('center-stage');
    mockViewportGeometry(container);

    const ev = createWheelEvent({
      ctrlKey: true,
      deltaY: -120,
      clientX: 200,
      clientY: 300,
    });
    container.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(stage.style.transform).toBe('');
    expect(onZoomPercentChange).not.toHaveBeenCalled();
  });

  it('resets zoom transform and notifies 100% when zoomResetNonce increments', () => {
    const onZoomPercentChange = vi.fn();
    const { rerender } = render(
      <GestureHarness
        onNext={vi.fn()}
        onPrev={vi.fn()}
        zoomResetNonce={0}
        onZoomPercentChange={onZoomPercentChange}
      />
    );
    const container = screen.getByTestId('container');
    const stage = screen.getByTestId('center-stage');
    mockViewportGeometry(container);

    container.dispatchEvent(
      createWheelEvent({
        ctrlKey: true,
        deltaY: -200,
        clientX: 200,
        clientY: 300,
      })
    );
    expect(stage.style.transform).toContain('scale(');

    rerender(
      <GestureHarness
        onNext={vi.fn()}
        onPrev={vi.fn()}
        zoomResetNonce={1}
        onZoomPercentChange={onZoomPercentChange}
      />
    );
    expect(stage.style.transform).toBe('');
    expect(onZoomPercentChange).toHaveBeenLastCalledWith(100);
  });
});
