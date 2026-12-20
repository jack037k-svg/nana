import { describe, expect, it } from 'vitest';
import { computeScrubPageFromClientX, computeScrubPageFromKey } from './scrubMath';

describe('computeScrubPageFromClientX', () => {
  it('returns 1 for single-page or zero-width tracks', () => {
    expect(computeScrubPageFromClientX(50, 0, 100, 1, false)).toBe(1);
    expect(computeScrubPageFromClientX(50, 0, 0, 10, false)).toBe(1);
    expect(computeScrubPageFromClientX(50, 0, -20, 10, true)).toBe(1);
  });

  it('maps LTR coordinates and clamps out-of-bounds values', () => {
    expect(computeScrubPageFromClientX(-10, 10, 200, 11, false)).toBe(1);
    expect(computeScrubPageFromClientX(10, 10, 200, 11, false)).toBe(1);
    expect(computeScrubPageFromClientX(110, 10, 200, 11, false)).toBe(6);
    expect(computeScrubPageFromClientX(210, 10, 200, 11, false)).toBe(11);
    expect(computeScrubPageFromClientX(500, 10, 200, 11, false)).toBe(11);
  });

  it('maps RTL coordinates and clamps out-of-bounds values', () => {
    expect(computeScrubPageFromClientX(-10, 10, 200, 11, true)).toBe(11);
    expect(computeScrubPageFromClientX(10, 10, 200, 11, true)).toBe(11);
    expect(computeScrubPageFromClientX(110, 10, 200, 11, true)).toBe(6);
    expect(computeScrubPageFromClientX(210, 10, 200, 11, true)).toBe(1);
    expect(computeScrubPageFromClientX(500, 10, 200, 11, true)).toBe(1);
  });
});

describe('computeScrubPageFromKey', () => {
  it('returns null for unsupported keys or single-page archives', () => {
    expect(computeScrubPageFromKey('Enter', 3, 10, false)).toBeNull();
    expect(computeScrubPageFromKey('ArrowRight', 1, 1, false)).toBeNull();
  });

  it('handles LTR navigation keys with clamping', () => {
    expect(computeScrubPageFromKey('ArrowRight', 5, 20, false)).toBe(6);
    expect(computeScrubPageFromKey('ArrowLeft', 5, 20, false)).toBe(4);
    expect(computeScrubPageFromKey('ArrowUp', 5, 20, false)).toBe(6);
    expect(computeScrubPageFromKey('ArrowDown', 5, 20, false)).toBe(4);
    expect(computeScrubPageFromKey('PageUp', 5, 20, false)).toBe(7);
    expect(computeScrubPageFromKey('PageDown', 5, 20, false)).toBe(3);
    expect(computeScrubPageFromKey('Home', 15, 20, false)).toBe(1);
    expect(computeScrubPageFromKey('End', 5, 20, false)).toBe(20);
    expect(computeScrubPageFromKey('ArrowLeft', 1, 20, false)).toBe(1);
    expect(computeScrubPageFromKey('ArrowRight', 20, 20, false)).toBe(20);
  });

  it('reverses horizontal arrows in RTL while preserving vertical/home/end semantics', () => {
    expect(computeScrubPageFromKey('ArrowRight', 5, 20, true)).toBe(4);
    expect(computeScrubPageFromKey('ArrowLeft', 5, 20, true)).toBe(6);
    expect(computeScrubPageFromKey('ArrowUp', 5, 20, true)).toBe(6);
    expect(computeScrubPageFromKey('ArrowDown', 5, 20, true)).toBe(4);
    expect(computeScrubPageFromKey('Home', 15, 20, true)).toBe(1);
    expect(computeScrubPageFromKey('End', 5, 20, true)).toBe(20);
  });
});
