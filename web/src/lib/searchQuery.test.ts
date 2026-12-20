import { describe, expect, it } from 'vitest';
import {
  getActiveSearchToken,
  getAppliedTagKeys,
  normalizeSearchFilter,
  parseChipToken,
  parseSearchQueryToChips,
  removeActiveSearchToken,
  serializeSearchQuery,
  splitSearchTokens,
  toggleSearchTagChip,
  upsertSearchTagChip,
} from './searchQuery';

describe('searchQuery utilities (space-only + hybrid chips)', () => {
  it('splits on ASCII and full-width spaces while preserving quotes and literal commas', () => {
    expect(splitSearchTokens('  artist:alpha$ \u3000 -sci-fi$   冒険  ')).toEqual([
      'artist:alpha$',
      '-sci-fi$',
      '冒険',
    ]);
    expect(splitSearchTokens('"female:short hair"$ "Morning Light" a,b')).toEqual([
      '"female:short hair"$',
      '"Morning Light"',
      'a,b',
    ]);
    expect(normalizeSearchFilter('  artist:a,b$ \u3000  female:glasses$  ')).toBe(
      'artist:a,b$ female:glasses$'
    );
    expect(normalizeSearchFilter('   \t\u3000  ')).toBe('');
  });

  it('parses exact-match tokens into chips and round-trips losslessly with freeText', () => {
    const parsed = parseSearchQueryToChips(
      'artist:alpha$ -"full color"$ "female:short hair"$ 冒険 "Morning Light"'
    );
    expect(parsed.chips.map((c) => ({ key: c.key, exclude: c.exclude, rawToken: c.rawToken }))).toEqual([
      { key: 'artist:alpha', exclude: false, rawToken: 'artist:alpha$' },
      { key: ':full color', exclude: true, rawToken: '-"full color"$' },
      { key: 'female:short hair', exclude: false, rawToken: '"female:short hair"$' },
    ]);
    expect(parsed.freeText).toBe('冒険 "Morning Light"');
    expect(serializeSearchQuery(parsed.chips, parsed.freeText)).toBe(
      'artist:alpha$ -"full color"$ "female:short hair"$ 冒険 "Morning Light"'
    );
  });

  it('supports value-only quotes and keeps non-exact terms in freeText', () => {
    const chip = parseChipToken('artist:"foo bar"$');
    expect(chip).toEqual({
      key: 'artist:foo bar',
      namespace: 'artist',
      text: 'foo bar',
      exclude: false,
      rawToken: '"artist:foo bar"$',
    });
    expect(parseChipToken('artist:alpha')).toBeNull();
    expect(parseChipToken('-fantasy')).toBeNull();
    expect(parseChipToken('clockwork')).toBeNull();
    expect(parseChipToken('a,b')).toBeNull();
  });

  it('deduplicates duplicate chip keys keeping the latest polarity', () => {
    const parsed = parseSearchQueryToChips('artist:alpha$ fantasy$ -artist:alpha$');
    expect(parsed.chips).toHaveLength(2);
    expect(parsed.chips[0]).toMatchObject({ key: 'artist:alpha', exclude: true });
    expect(parsed.chips[1]).toMatchObject({ key: ':fantasy', exclude: false });
  });

  it('detects active typing token for ASCII space, full-width space, negation, and open quotes', () => {
    expect(getActiveSearchToken('')).toMatchObject({ isTyping: false, token: '' });
    expect(getActiveSearchToken('冒険 ')).toMatchObject({ isTyping: false, token: '' });
    expect(getActiveSearchToken('冒険 -ファ')).toMatchObject({
      isTyping: true,
      isNeg: true,
      token: 'ファ',
      prefixRaw: '冒険',
    });
    expect(getActiveSearchToken('冒険\u3000ファ')).toMatchObject({
      isTyping: true,
      isNeg: false,
      token: 'ファ',
      prefixRaw: '冒険',
    });
    expect(getActiveSearchToken('"short ha')).toMatchObject({
      isTyping: true,
      token: 'short ha',
    });
    expect(getActiveSearchToken('"Morning Light"')).toMatchObject({
      isTyping: false,
      isCompletedExact: true,
    });
  });

  it('removes only the active trailing token while preserving preceding free text', () => {
    expect(removeActiveSearchToken('冒険 -ファ')).toBe('冒険');
    expect(removeActiveSearchToken('冒険\u3000ファ')).toBe('冒険');
    expect(removeActiveSearchToken('ね')).toBe('');
    expect(removeActiveSearchToken('"Morning Light" -gr')).toBe('"Morning Light"');
  });

  it('toggles and upserts chips cleanly', () => {
    let chips = toggleSearchTagChip([], 'artist', 'alpha');
    expect(chips.map((c) => c.rawToken)).toEqual(['artist:alpha$']);

    // Flip polarity via toggle with exclude=true
    chips = toggleSearchTagChip(chips, 'artist', 'alpha', true);
    expect(chips.map((c) => c.rawToken)).toEqual(['-artist:alpha$']);

    // Upsert keeps existing chip instead of removing
    chips = upsertSearchTagChip(chips, 'artist', 'alpha', true);
    expect(chips.map((c) => c.rawToken)).toEqual(['-artist:alpha$']);

    // Toggle with same polarity removes it
    chips = toggleSearchTagChip(chips, 'artist', 'alpha', true);
    expect(chips).toEqual([]);
  });

  it('extracts applied canonical tag keys regardless of negation, quotes, or $', () => {
    const keys = getAppliedTagKeys('language:japanese$ -"full color"$ artist:テスト作家$ a,b');
    expect(keys.has('language:japanese')).toBe(true);
    expect(keys.has(':full color')).toBe(true);
    expect(keys.has('artist:テスト作家')).toBe(true);
    expect(keys.has(':a,b')).toBe(true);
  });
});
