import { describe, expect, it } from 'vitest';
import {
  getActiveSearchToken,
  getAppliedTagKeys,
  normalizeSearchFilter,
  splitSearchTokens,
  toggleOrInsertTagQuery,
} from './searchQuery';

describe('searchQuery utilities', () => {
  it('normalizes trailing spaces after exact-match $ without breaking multi-word titles', () => {
    expect(normalizeSearchFilter('language:japanese$ ')).toBe('language:japanese$');
    expect(normalizeSearchFilter('  language:japanese$  ,  female:glasses$  ')).toBe(
      'language:japanese$, female:glasses$'
    );
    expect(normalizeSearchFilter('language:japanese$, ')).toBe('language:japanese$');
    expect(normalizeSearchFilter('clockwork bakery')).toBe('clockwork bakery');
    expect(normalizeSearchFilter('  ,  ')).toBe('');
  });

  it('preserves commas inside double-quoted tag tokens', () => {
    expect(splitSearchTokens('"artist:a, b"$, female:glasses$')).toEqual([
      '"artist:a, b"$',
      ' female:glasses$',
    ]);
    expect(normalizeSearchFilter(' "artist:a, b"$ ,  female:glasses$ ')).toBe(
      '"artist:a, b"$, female:glasses$'
    );
  });

  it('detects active typing token vs completed exact tag', () => {
    const typing = getActiveSearchToken('language:japanese$, -gl');
    expect(typing.isTyping).toBe(true);
    expect(typing.isNeg).toBe(true);
    expect(typing.token).toBe('gl');

    const completed = getActiveSearchToken('language:japanese$ ');
    expect(completed.isTyping).toBe(false);
    expect(completed.isCompletedExact).toBe(true);
  });

  it('inserts, appends with comma separator, excludes, and toggles tags cleanly', () => {
    // Replace partial token without trailing space
    expect(toggleOrInsertTagQuery('la', 'language', 'japanese')).toBe('language:japanese$');

    // Append second tag with comma delimiter
    expect(toggleOrInsertTagQuery('language:japanese$', 'female', 'glasses')).toBe(
      'language:japanese$, female:glasses$'
    );

    // Replace second partial token preserving leading '-'
    expect(toggleOrInsertTagQuery('language:japanese$, -gl', 'female', 'glasses')).toBe(
      'language:japanese$, -female:glasses$'
    );

    // Toggle off already-selected tag
    expect(toggleOrInsertTagQuery('language:japanese$, female:glasses$', 'female', 'glasses')).toBe(
      'language:japanese$'
    );

    // Flip polarity when exclude=true on existing positive tag
    expect(toggleOrInsertTagQuery('language:japanese$', 'language', 'japanese', true)).toBe(
      '-language:japanese$'
    );
  });

  it('extracts applied canonical tag keys regardless of negation, quotes, or $', () => {
    const keys = getAppliedTagKeys('language:japanese$, -"full color"$, artist:テスト作家$');
    expect(keys.has('language:japanese')).toBe(true);
    expect(keys.has(':full color')).toBe(true);
    expect(keys.has('artist:テスト作家')).toBe(true);
  });
});
