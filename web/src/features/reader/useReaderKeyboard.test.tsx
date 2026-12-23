// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { useReaderKeyboard } from './useReaderKeyboard';

vi.mock('@/stores/jobs', () => ({
  useJobActions: () => ({ notify: vi.fn() }),
}));

interface HarnessProps {
  isZoomed?: boolean;
  fitMode?: 'contain' | 'width' | 'height';
  endPageEdge?: 'start' | 'end' | null;
  goNext?: () => void;
  goPrev?: () => void;
  onResetZoom?: () => void;
}

function KeyboardHarness({
  isZoomed = false,
  fitMode = 'contain',
  endPageEdge = null,
  goNext = vi.fn(),
  goPrev = vi.fn(),
  onResetZoom = vi.fn(),
}: HarnessProps) {
  useReaderKeyboard({
    rtl: true,
    isVertical: false,
    fitMode,
    spreadCoverOffset: false,
    isDetailOpen: false,
    showThumbs: false,
    showQuickSettings: false,
    endPageEdge,
    autoScrollActive: false,
    isZoomed,
    onResetZoom,
    goNext,
    goPrev,
    toggleFullscreen: vi.fn(),
    stopAutoScroll: vi.fn(),
    onDismissEndPage: vi.fn(),
    onCloseThumbs: vi.fn(),
    onCloseQuickSettings: vi.fn(),
    onExit: vi.fn(),
  });
  return null;
}

function createWheelEvent(init: { ctrlKey?: boolean; deltaY?: number }): WheelEvent {
  const ev = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaY: init.deltaY ?? 0,
  });
  Object.defineProperty(ev, 'ctrlKey', { value: init.ctrlKey ?? false });
  return ev;
}

describe('useReaderKeyboard wheel and Ctrl+0 zoom guards', () => {
  it('ignores Ctrl+wheel and does not turn pages', () => {
    const goNext = vi.fn();
    const goPrev = vi.fn();
    render(<KeyboardHarness goNext={goNext} goPrev={goPrev} />);

    window.dispatchEvent(createWheelEvent({ ctrlKey: true, deltaY: 120 }));
    window.dispatchEvent(createWheelEvent({ ctrlKey: true, deltaY: -120 }));

    expect(goNext).not.toHaveBeenCalled();
    expect(goPrev).not.toHaveBeenCalled();
  });

  it('ignores normal wheel while zoomed in', () => {
    const goNext = vi.fn();
    const goPrev = vi.fn();
    render(<KeyboardHarness isZoomed goNext={goNext} goPrev={goPrev} />);

    window.dispatchEvent(createWheelEvent({ deltaY: 120 }));
    window.dispatchEvent(createWheelEvent({ deltaY: -120 }));

    expect(goNext).not.toHaveBeenCalled();
    expect(goPrev).not.toHaveBeenCalled();
  });

  it('still turns pages on normal wheel in contain mode when not zoomed', () => {
    const goNext = vi.fn();
    render(<KeyboardHarness isZoomed={false} fitMode="contain" goNext={goNext} />);

    window.dispatchEvent(createWheelEvent({ deltaY: 120 }));
    expect(goNext).toHaveBeenCalledTimes(1);
  });

  it('resets zoom on Ctrl+0 only when zoomed in', () => {
    const onResetZoom = vi.fn();
    const { rerender } = render(<KeyboardHarness isZoomed={false} onResetZoom={onResetZoom} />);

    const evNotZoomed = new KeyboardEvent('keydown', {
      key: '0',
      code: 'Digit0',
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(evNotZoomed);
    expect(evNotZoomed.defaultPrevented).toBe(false);
    expect(onResetZoom).not.toHaveBeenCalled();

    rerender(<KeyboardHarness isZoomed onResetZoom={onResetZoom} />);
    const evZoomed = new KeyboardEvent('keydown', {
      key: '0',
      code: 'Digit0',
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(evZoomed);
    expect(evZoomed.defaultPrevented).toBe(true);
    expect(onResetZoom).toHaveBeenCalledTimes(1);
  });
});
