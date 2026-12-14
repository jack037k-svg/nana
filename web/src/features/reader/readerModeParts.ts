import type { ReadingMode } from '@/stores/settings';

export type PrimaryReadingMode = 'single' | 'spread' | 'vertical';
export type ReadingDirection = 'rtl' | 'ltr';

export interface ReaderModeParts {
  primary: PrimaryReadingMode;
  direction: ReadingDirection;
  verticalGapless: boolean;
}

export function decomposeReadingMode(
  mode: ReadingMode,
  fallbackDirection: ReadingDirection = 'ltr'
): ReaderModeParts {
  switch (mode) {
    case 'single-rtl':
      return { primary: 'single', direction: 'rtl', verticalGapless: false };
    case 'single-ltr':
      return { primary: 'single', direction: 'ltr', verticalGapless: false };
    case 'spread-rtl':
      return { primary: 'spread', direction: 'rtl', verticalGapless: false };
    case 'spread-ltr':
      return { primary: 'spread', direction: 'ltr', verticalGapless: false };
    case 'vertical':
      return { primary: 'vertical', direction: fallbackDirection, verticalGapless: false };
    case 'vertical-gapless':
      return { primary: 'vertical', direction: fallbackDirection, verticalGapless: true };
  }
}

export function composeReadingMode(parts: ReaderModeParts): ReadingMode {
  if (parts.primary === 'vertical') {
    return parts.verticalGapless ? 'vertical-gapless' : 'vertical';
  }
  return `${parts.primary}-${parts.direction}`;
}
