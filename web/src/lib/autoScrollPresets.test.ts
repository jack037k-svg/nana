import { describe, expect, it } from 'vitest';
import {
  AUTO_SCROLL_INTERVAL_CONFIG,
  AUTO_SCROLL_SPEED_CONFIG,
  arePresetsEqual,
  DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS,
  DEFAULT_AUTO_SCROLL_SPEED_PRESETS,
  findNearestPresetIndex,
  normalizeAutoScrollPresetIndex,
  normalizeAutoScrollPresets,
  updateAutoScrollPresetSlot,
} from './autoScrollPresets';

describe('autoScrollPresets', () => {
  it('normalizes valid, unsorted, step-misaligned, and out-of-range tuples', () => {
    expect(
      normalizeAutoScrollPresets([2, 4, 6], AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([2, 4, 6]);
    expect(
      normalizeAutoScrollPresets([8, 2, 5], AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([2, 5, 8]);
    expect(
      normalizeAutoScrollPresets([22, 43, 148], AUTO_SCROLL_SPEED_CONFIG, DEFAULT_AUTO_SCROLL_SPEED_PRESETS)
    ).toEqual([20, 45, 150]);
    expect(
      normalizeAutoScrollPresets([-10, 5, 999], AUTO_SCROLL_SPEED_CONFIG, DEFAULT_AUTO_SCROLL_SPEED_PRESETS)
    ).toEqual([20, 25, 240]);
  });

  it('enforces strict ascending gaps and saturates cleanly at boundaries', () => {
    expect(
      normalizeAutoScrollPresets([30, 30, 30], AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([28, 29, 30]);
    expect(
      normalizeAutoScrollPresets([1, 1, 1], AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([1, 2, 3]);
    expect(
      normalizeAutoScrollPresets([240, 240, 240], AUTO_SCROLL_SPEED_CONFIG, DEFAULT_AUTO_SCROLL_SPEED_PRESETS)
    ).toEqual([230, 235, 240]);
    expect(
      normalizeAutoScrollPresets([20, 20, 20], AUTO_SCROLL_SPEED_CONFIG, DEFAULT_AUTO_SCROLL_SPEED_PRESETS)
    ).toEqual([20, 25, 30]);
  });

  it('falls back to default for invalid shapes or non-finite values', () => {
    expect(
      normalizeAutoScrollPresets(null, AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([2, 4, 6]);
    expect(
      normalizeAutoScrollPresets([2, 4], AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([2, 4, 6]);
    expect(
      normalizeAutoScrollPresets([2, Number.NaN, 6], AUTO_SCROLL_INTERVAL_CONFIG, DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS)
    ).toEqual([2, 4, 6]);
    expect(
      normalizeAutoScrollPresets([45, '90', 150], AUTO_SCROLL_SPEED_CONFIG, DEFAULT_AUTO_SCROLL_SPEED_PRESETS)
    ).toEqual([45, 90, 150]);
  });

  it('normalizes preset indices safely', () => {
    expect(normalizeAutoScrollPresetIndex(0)).toBe(0);
    expect(normalizeAutoScrollPresetIndex(1)).toBe(1);
    expect(normalizeAutoScrollPresetIndex(2)).toBe(2);
    expect(normalizeAutoScrollPresetIndex(3)).toBe(1);
    expect(normalizeAutoScrollPresetIndex(-1, 0)).toBe(0);
    expect(normalizeAutoScrollPresetIndex('2')).toBe(1);
  });

  it('finds nearest preset index with lower-index tie breaking', () => {
    expect(findNearestPresetIndex([2, 4, 6], 2)).toBe(0);
    expect(findNearestPresetIndex([2, 4, 6], 3)).toBe(0); // tie between 2 and 4 -> 0
    expect(findNearestPresetIndex([2, 4, 6], 5)).toBe(1); // tie between 4 and 6 -> 1
    expect(findNearestPresetIndex([2, 4, 6], 10)).toBe(2);
    expect(findNearestPresetIndex([45, 90, 150], 1)).toBe(0);
    expect(findNearestPresetIndex([45, 90, 150], 125)).toBe(2);
  });

  it('pushes adjacent slots to preserve strict ascending order and clamps at bounds', () => {
    expect(updateAutoScrollPresetSlot([2, 4, 6], 0, 5, AUTO_SCROLL_INTERVAL_CONFIG)).toEqual([5, 6, 7]);
    expect(updateAutoScrollPresetSlot([2, 4, 6], 0, 30, AUTO_SCROLL_INTERVAL_CONFIG)).toEqual([28, 29, 30]);
    expect(updateAutoScrollPresetSlot([4, 6, 8], 2, 5, AUTO_SCROLL_INTERVAL_CONFIG)).toEqual([3, 4, 5]);
    expect(updateAutoScrollPresetSlot([4, 6, 8], 2, 1, AUTO_SCROLL_INTERVAL_CONFIG)).toEqual([1, 2, 3]);
    expect(updateAutoScrollPresetSlot([45, 90, 150], 1, 30, AUTO_SCROLL_SPEED_CONFIG)).toEqual([25, 30, 150]);
    expect(updateAutoScrollPresetSlot([45, 90, 150], 1, 200, AUTO_SCROLL_SPEED_CONFIG)).toEqual([45, 200, 205]);
    expect(updateAutoScrollPresetSlot([45, 90, 150], 1, 10, AUTO_SCROLL_SPEED_CONFIG)).toEqual([20, 25, 150]);
    expect(updateAutoScrollPresetSlot([45, 90, 150], 1, 240, AUTO_SCROLL_SPEED_CONFIG)).toEqual([45, 235, 240]);
  });

  it('compares preset tuples element-wise', () => {
    expect(arePresetsEqual([2, 4, 6], [2, 4, 6])).toBe(true);
    expect(arePresetsEqual([2, 4, 6], [2, 5, 6])).toBe(false);
  });
});
