import { describe, expect, it } from 'vitest';
import {
  filterTagStatCandidates,
  findCreatorTag,
  findDuplicateDateDays,
  formatDateTagValue,
  formatTagDisplayText,
  formatTagDraft,
  groupTagConversions,
  groupTagStatsByNamespace,
  normalizeTagKey,
  parseSingleTagInput,
  parseTagConversionLines,
  parseTagsString,
  partitionTagsForDetail,
  serializeTags,
  sortTagsBySource,
  toTagDrafts,
} from './tags';

describe('date_added tag formatting', () => {
  it('converts unix seconds and milliseconds to YYYY/MM/DD and preserves non-timestamps', () => {
    const sec = 1736467200;
    const expectedDate = new Date(sec * 1000);
    const y = expectedDate.getFullYear();
    const m = String(expectedDate.getMonth() + 1).padStart(2, '0');
    const d = String(expectedDate.getDate()).padStart(2, '0');
    const hh = String(expectedDate.getHours()).padStart(2, '0');
    const mm = String(expectedDate.getMinutes()).padStart(2, '0');

    expect(formatDateTagValue(String(sec))).toBe(`${y}/${m}/${d}`);
    expect(formatDateTagValue(String(sec), true)).toBe(`${y}/${m}/${d} ${hh}:${mm}`);
    expect(formatDateTagValue(String(sec * 1000))).toBe(`${y}/${m}/${d}`);

    expect(formatDateTagValue('sakurai')).toBe('sakurai');
    expect(formatDateTagValue('12345')).toBe('12345');
  });

  it('adds time only for duplicate date_added days and leaves other namespaces untouched', () => {
    const base = new Date(2025, 0, 10, 9, 0, 0).getTime() / 1000;
    const sameDay = new Date(2025, 0, 10, 15, 30, 0).getTime() / 1000;
    const otherDay = new Date(2025, 0, 11, 10, 0, 0).getTime() / 1000;

    const dupes = findDuplicateDateDays([
      { text: String(base) },
      { text: String(sameDay) },
      { text: String(otherDay) },
    ]);

    expect(dupes.has('2025/01/10')).toBe(true);
    expect(dupes.has('2025/01/11')).toBe(false);

    expect(formatTagDisplayText('date_added', String(base), dupes)).toBe('2025/01/10 09:00');
    expect(formatTagDisplayText('date_added', String(sameDay), dupes)).toBe('2025/01/10 15:30');
    expect(formatTagDisplayText('date_added', String(otherDay), dupes)).toBe('2025/01/11');
    expect(formatTagDisplayText('artist', String(base), dupes)).toBe(String(base));
  });

  it('sorts date_added group newest-first by timestamp', () => {
    const groups = groupTagStatsByNamespace([
      { namespace: 'date_added', text: '1736467200', count: 1 },
      { namespace: 'date_added', text: '1796800000', count: 1 },
      { namespace: 'date_added', text: '1741564800', count: 3 },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].tags.map((t) => t.text)).toEqual(['1796800000', '1741564800', '1736467200']);
  });
});

describe('tag draft parsing/serialization', () => {
  it('parses comma-separated tags preserving order, namespaces, and spaces in text', () => {
    expect(
      parseTagsString('artist:黒田ケンジ, group:満腹亭, slice of life ,date_added:1744000000')
    ).toEqual([
      { namespace: 'artist', text: '黒田ケンジ' },
      { namespace: 'group', text: '満腹亭' },
      { namespace: '', text: 'slice of life' },
      { namespace: 'date_added', text: '1744000000' },
    ]);
  });

  it('round-trips through serializeTags without reordering', () => {
    const raw = 'gourmet,artist:黒田ケンジ,date_added:1744000000';
    expect(serializeTags(parseTagsString(raw))).toBe(raw);
  });

  it('drops empty segments and treats non-namespace colons as plain text', () => {
    expect(parseTagsString(' ,12:30,, artist: ')).toEqual([
      { namespace: '', text: '12:30' },
      { namespace: '', text: 'artist:' },
    ]);
  });

  it('parses a single typed tag with optional namespace prefix', () => {
    expect(parseSingleTagInput('Artist: 山田花子 ')).toEqual({ namespace: 'artist', text: '山田花子' });
    expect(parseSingleTagInput('グルメ')).toEqual({ namespace: '', text: 'グルメ' });
    // Matches backend ParseSingleTag: whitespace around the colon is trimmed.
    expect(parseSingleTagInput('genre : SF')).toEqual({ namespace: 'genre', text: 'SF' });
  });

  it('converts structured archive tags to drafts and normalizes keys', () => {
    expect(
      toTagDrafts([
        { namespace: 'artist', text: 'X' },
        { namespace: '', text: 'plain' },
      ])
    ).toEqual([
      { namespace: 'artist', text: 'X' },
      { namespace: '', text: 'plain' },
    ]);
    expect(normalizeTagKey('Artist ', ' Foo ')).toBe('artist:foo');
  });
});

describe('tag conversion text syntax', () => {
  it('parses valid lines, skips blanks/comments, and normalizes namespace case', () => {
    const rows = parseTagConversionLines(
      [
        'Genre:SF => GENRE:Sci-Fi',
        '',
        '# comment',
        'plain => character:Hero',
        'character:Old => character:Hero',
      ].join('\n')
    );
    expect(rows.map((r) => r.line)).toEqual([1, 4, 5]);
    expect(rows[0]).toMatchObject({
      source: { namespace: 'genre', text: 'SF' },
      target: { namespace: 'genre', text: 'Sci-Fi' },
    });
    expect(rows[1].source).toEqual({ namespace: '', text: 'plain' });
    expect(rows.every((r) => !r.error)).toBe(true);
  });

  it('flags format, comma, reserved, too-long, same, and duplicate errors', () => {
    const longTarget = `ns:${'x'.repeat(210)}`;
    const rows = parseTagConversionLines(
      [
        'genre:SF -> genre:Sci-Fi',
        'a => b => c',
        'tag:one,two => tag:three',
        'date_added:123 => character:Hero',
        `genre:Old => ${longTarget}`,
        'tag:Same => TAG:same',
        'tag:Dup => tag:A',
        'TAG:dup => tag:B',
      ].join('\n')
    );
    expect(rows.map((r) => r.error)).toEqual([
      'format',
      'format',
      'comma',
      'reserved',
      'targetTooLong',
      'same',
      undefined,
      'duplicate',
    ]);
    expect(rows[7].duplicateOfLine).toBe(7);
  });

  it('groups by target in first-appearance order and skips error rows', () => {
    const rows = parseTagConversionLines(
      [
        'character:OldA => character:Hero',
        'genre:SF => genre:Sci-Fi',
        'character:OldB => CHARACTER:hero',
        'broken line',
        'character:Hero => character:Legend',
      ].join('\n')
    );
    const groups = groupTagConversions(rows);
    expect(groups.map((g) => formatTagDraft(g.target))).toEqual([
      'character:Hero',
      'genre:Sci-Fi',
      'character:Legend',
    ]);
    expect(groups[0].sources.map(formatTagDraft)).toEqual(['character:OldA', 'character:OldB']);
    expect(groups[0].lines).toEqual([1, 3]);
  });
});

describe('filterTagStatCandidates', () => {
  const stats = [
    { namespace: 'series', text: '週末グルメ紀行', count: 73 },
    { namespace: '', text: 'グルメ', count: 301 },
    { namespace: 'artist', text: '黒田ケンジ', count: 128 },
    { namespace: 'series', text: '週末グルメ紀行 京都編', count: 12 },
  ];

  it('matches by substring and sorts by weight desc', () => {
    const result = filterTagStatCandidates(stats, 'グルメ');
    expect(result.map((t) => t.text)).toEqual(['グルメ', '週末グルメ紀行', '週末グルメ紀行 京都編']);
  });

  it('matches namespace-prefixed tokens and respects the limit', () => {
    expect(filterTagStatCandidates(stats, 'series:週末').map((t) => t.text)).toEqual([
      '週末グルメ紀行',
      '週末グルメ紀行 京都編',
    ]);
    expect(filterTagStatCandidates(stats, 'グルメ', 2)).toHaveLength(2);
  });

  it('returns nothing for an empty token', () => {
    expect(filterTagStatCandidates(stats, '  ')).toEqual([]);
  });
});

describe('detail tag ordering and creator extraction', () => {
  it('stably sorts tags as auto -> manual -> unknown -> tagger', () => {
    const input = [
      { raw: 'general:sketch', namespace: 'general', text: 'sketch', source: 'tagger' },
      { raw: 'note:favorite', namespace: 'note', text: 'favorite', source: 'manual' },
      { raw: 'misc:legacy', namespace: 'misc', text: 'legacy' },
      { raw: 'artist:example', namespace: 'artist', text: 'example', source: 'auto' },
      { raw: 'general:monochrome', namespace: 'general', text: 'monochrome', source: 'tagger' },
      { raw: 'group:sample-circle', namespace: 'group', text: 'sample-circle', source: 'auto' },
      { raw: 'series:demo', namespace: 'series', text: 'demo', source: 'manual' },
    ];

    expect(sortTagsBySource(input).map((t) => t.raw)).toEqual([
      'artist:example',
      'group:sample-circle',
      'note:favorite',
      'series:demo',
      'misc:legacy',
      'general:sketch',
      'general:monochrome',
    ]);

    const partitioned = partitionTagsForDetail(input);
    expect(partitioned.primary.map((t) => t.raw)).toEqual([
      'artist:example',
      'group:sample-circle',
      'note:favorite',
      'series:demo',
      'misc:legacy',
    ]);
    expect(partitioned.tagger.map((t) => t.raw)).toEqual([
      'general:sketch',
      'general:monochrome',
    ]);
  });

  it('prefers artist over group for creator eyebrow and ignores blanks', () => {
    expect(
      findCreatorTag([
        { namespace: 'group', text: 'Sample Circle' },
        { namespace: 'Artist', text: 'Example Author' },
      ])
    ).toEqual({ namespace: 'artist', text: 'Example Author' });

    expect(
      findCreatorTag([
        { namespace: 'artist', text: '   ' },
        { namespace: 'GROUP', text: 'Sample Circle' },
      ])
    ).toEqual({ namespace: 'group', text: 'Sample Circle' });

    expect(
      findCreatorTag([{ namespace: 'general', text: 'sketch' }])
    ).toBeNull();
  });
});
