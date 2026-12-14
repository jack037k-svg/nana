import { describe, expect, it } from 'vitest';
import type { ReadingMode } from '@/stores/settings';
import { composeReadingMode, decomposeReadingMode } from './readerModeParts';

describe('readerModeParts', () => {
  it('round-trips all 6 ReadingMode values', () => {
    const modes: ReadingMode[] = [
      'single-rtl',
      'single-ltr',
      'spread-rtl',
      'spread-ltr',
      'vertical',
      'vertical-gapless',
    ];

    for (const mode of modes) {
      const parts = decomposeReadingMode(mode);
      expect(composeReadingMode(parts)).toBe(mode);
    }
  });

  it('preserves fallbackDirection when decomposing vertical modes', () => {
    expect(decomposeReadingMode('vertical', 'rtl')).toEqual({
      primary: 'vertical',
      direction: 'rtl',
      verticalGapless: false,
    });
    expect(decomposeReadingMode('vertical-gapless', 'ltr')).toEqual({
      primary: 'vertical',
      direction: 'ltr',
      verticalGapless: true,
    });
  });

  it('composes primary mode changes cleanly', () => {
    expect(composeReadingMode({ primary: 'single', direction: 'rtl', verticalGapless: true })).toBe('single-rtl');
    expect(composeReadingMode({ primary: 'spread', direction: 'ltr', verticalGapless: false })).toBe('spread-ltr');
    expect(composeReadingMode({ primary: 'vertical', direction: 'rtl', verticalGapless: false })).toBe('vertical');
    expect(composeReadingMode({ primary: 'vertical', direction: 'ltr', verticalGapless: true })).toBe(
      'vertical-gapless'
    );
  });
});
