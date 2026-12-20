import type { Tag, TagStat } from '@/api/types';
import { compareStrings, translate, type Locale, type MessageKey } from '@/i18n';
import { formatDateTime } from '@/lib/format';
import { getCurrentLocale } from '@/stores/settings';

export function formatDateTagValue(raw: string, includeTime = false): string {
  const trimmed = raw.trim();
  if (!/^\d{9,13}$/.test(trimmed)) return raw;
  const num = Number(trimmed);
  const ms = trimmed.length >= 12 ? num : num * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return raw;
  return formatDateTime(d, includeTime);
}

export function findDuplicateDateDays(tags: Pick<TagStat, 'text'>[]): Set<string> {
  const counts = new Map<string, number>();
  for (const t of tags) {
    const day = formatDateTagValue(t.text, false);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const dupes = new Set<string>();
  for (const [day, count] of counts.entries()) {
    if (count > 1) dupes.add(day);
  }
  return dupes;
}

export function formatTagDisplayText(
  namespace: string | null | undefined,
  text: string,
  duplicateDays?: Set<string>
): string {
  if ((namespace ?? '').trim().toLowerCase() === 'date_added') {
    const day = formatDateTagValue(text, false);
    return duplicateDays?.has(day) ? formatDateTagValue(text, true) : day;
  }
  return text;
}

export function normalizeTagKey(namespace: string | null | undefined, text: string): string {
  return `${(namespace ?? '').trim().toLowerCase()}:${text.trim().toLowerCase()}`;
}

/** Editable draft representation of a tag. Empty namespace means "no namespace". */
export interface TagDraft {
  namespace: string;
  text: string;
  /**
   * Origin of the tag as loaded from the server (auto/manual/tagger).
   * Display-only: it is never serialized back to the API, and drafts created
   * in the editor leave it undefined.
   */
  source?: string;
}

/** Maps a server tag source to its i18n label key, or null when unknown/absent. */
export function tagSourceLabelKey(source: string | null | undefined): MessageKey | null {
  switch ((source ?? '').trim().toLowerCase()) {
    case 'auto':
      return 'tag.source.auto';
    case 'manual':
      return 'tag.source.manual';
    case 'tagger':
      return 'tag.source.tagger';
    default:
      return null;
  }
}

function tagSourceRank(source: string | null | undefined): number {
  switch ((source ?? '').trim().toLowerCase()) {
    case 'auto':
      return 0;
    case 'manual':
      return 1;
    case 'tagger':
      return 3;
    default:
      return 2;
  }
}

/**
 * Stably sorts tags by origin: auto (rule) -> manual -> unknown/empty -> tagger.
 * Relative order inside each origin bucket is preserved.
 */
export function sortTagsBySource<T extends Pick<Tag, 'source'>>(tags: readonly T[]): T[] {
  return tags
    .map((tag, index) => ({ tag, rank: tagSourceRank(tag.source), index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.tag);
}

/** Splits tags (sorted by origin) into non-tagger primary tags and tagger tags. */
export function partitionTagsForDetail<T extends Pick<Tag, 'source'>>(
  tags: readonly T[]
): { primary: T[]; tagger: T[]; sorted: T[] } {
  const sorted = sortTagsBySource(tags);
  const primary: T[] = [];
  const tagger: T[] = [];
  for (const tag of sorted) {
    if ((tag.source ?? '').trim().toLowerCase() === 'tagger') {
      tagger.push(tag);
    } else {
      primary.push(tag);
    }
  }
  return { primary, tagger, sorted };
}

/** Returns the first artist tag, falling back to the first group tag. */
export function findCreatorTag(
  tags: readonly Pick<Tag, 'namespace' | 'text'>[]
): { namespace: 'artist' | 'group'; text: string } | null {
  let groupMatch: string | null = null;
  for (const tag of tags) {
    const ns = (tag.namespace ?? '').trim().toLowerCase();
    const text = tag.text.trim();
    if (!text) continue;
    if (ns === 'artist') return { namespace: 'artist', text };
    if (ns === 'group' && groupMatch === null) groupMatch = text;
  }
  return groupMatch ? { namespace: 'group', text: groupMatch } : null;
}

export const TAG_NAMESPACE_RE = /^[a-zA-Z_][\w-]*$/;

/** Splits one comma-separated segment into namespace/text (namespace-less when no valid `ns:` prefix). */
function splitTagSegment(segment: string): TagDraft {
  const trimmed = segment.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const ns = trimmed.slice(0, colonIdx).trim();
    const text = trimmed.slice(colonIdx + 1).trim();
    if (TAG_NAMESPACE_RE.test(ns) && text) {
      return { namespace: ns.toLowerCase(), text };
    }
  }
  return { namespace: '', text: trimmed };
}

/** Parses a comma-separated tag string preserving order. */
export function parseTagsString(raw: string): TagDraft[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(splitTagSegment)
    .filter((t) => t.text !== '');
}

/** Merges multiple tag draft lists while deduplicating case-insensitively by (namespace, text). */
export function mergeUniqueTags(...lists: readonly (readonly TagDraft[])[]): TagDraft[] {
  const seen = new Set<string>();
  const out: TagDraft[] = [];
  for (const list of lists) {
    for (const tag of list) {
      const text = tag.text.trim();
      if (!text) continue;
      const key = normalizeTagKey(tag.namespace, text);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ namespace: tag.namespace.trim().toLowerCase(), text });
    }
  }
  return out;
}

/** Serializes draft tags back to the comma-separated string expected by the update API. Order is preserved. */
export function serializeTags(tags: readonly TagDraft[]): string {
  return tags
    .map((t) => {
      const ns = t.namespace.trim();
      const text = t.text.trim();
      return ns ? `${ns}:${text}` : text;
    })
    .filter(Boolean)
    .join(',');
}

/** Parses a single tag typed into the chip editor's add field (`ns:text` or plain text). */
export function parseSingleTagInput(raw: string): TagDraft {
  return splitTagSegment(raw);
}

/** Serializes one tag draft back to `ns:text` (or bare text when namespace-less). */
export function formatTagDraft(tag: Pick<TagDraft, 'namespace' | 'text'>): string {
  const ns = tag.namespace.trim();
  const text = tag.text.trim();
  return ns ? `${ns}:${text}` : text;
}

export type TagConversionError = 'format' | 'comma' | 'reserved' | 'targetTooLong' | 'same' | 'duplicate';

export interface TagConversionRow {
  /** 1-based line number in the source text. */
  line: number;
  raw: string;
  source: TagDraft | null;
  target: TagDraft | null;
  error?: TagConversionError;
  /** For `duplicate` errors: line number of the first occurrence of the source. */
  duplicateOfLine?: number;
}

/**
 * Parses the text conversion syntax (`source => target`, one per line) used by
 * the settings tag-conversion section. Blank lines and `#` comments are
 * skipped. Validation mirrors the merge API: comma-free entries, no reserved
 * `date_added` namespace, target length within the API limit, no self-merge,
 * and each source may appear only once. Existence/count checks against tag
 * stats are left to the caller.
 */
export function parseTagConversionLines(text: string): TagConversionRow[] {
  const rows: TagConversionRow[] = [];
  const seenSources = new Map<string, number>();
  text.split(/\r?\n/).forEach((rawLine, idx) => {
    const line = idx + 1;
    const raw = rawLine.trim();
    if (!raw || raw.startsWith('#')) return;
    const parts = raw.split('=>');
    if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
      rows.push({ line, raw, source: null, target: null, error: 'format' });
      return;
    }
    const source = parseSingleTagInput(parts[0]);
    const target = parseSingleTagInput(parts[1]);
    if (source.text.includes(',') || target.text.includes(',')) {
      rows.push({ line, raw, source, target, error: 'comma' });
      return;
    }
    if (source.namespace === 'date_added' || target.namespace === 'date_added') {
      rows.push({ line, raw, source, target, error: 'reserved' });
      return;
    }
    if (Array.from(formatTagDraft(target)).length > 200) {
      rows.push({ line, raw, source, target, error: 'targetTooLong' });
      return;
    }
    if (normalizeTagKey(source.namespace, source.text) === normalizeTagKey(target.namespace, target.text)) {
      rows.push({ line, raw, source, target, error: 'same' });
      return;
    }
    const sourceKey = normalizeTagKey(source.namespace, source.text);
    const firstLine = seenSources.get(sourceKey);
    if (firstLine !== undefined) {
      rows.push({ line, raw, source, target, error: 'duplicate', duplicateOfLine: firstLine });
      return;
    }
    seenSources.set(sourceKey, line);
    rows.push({ line, raw, source, target });
  });
  return rows;
}

export interface TagConversionGroup {
  target: TagDraft;
  targetKey: string;
  sources: TagDraft[];
  lines: number[];
}

/** Groups valid conversion rows by target, preserving first-appearance order of both groups and sources. */
export function groupTagConversions(rows: readonly TagConversionRow[]): TagConversionGroup[] {
  const groups: TagConversionGroup[] = [];
  const byKey = new Map<string, TagConversionGroup>();
  for (const row of rows) {
    if (row.error || !row.source || !row.target) continue;
    const targetKey = normalizeTagKey(row.target.namespace, row.target.text);
    let group = byKey.get(targetKey);
    if (!group) {
      group = { target: row.target, targetKey, sources: [], lines: [] };
      byKey.set(targetKey, group);
      groups.push(group);
    }
    group.sources.push(row.source);
    group.lines.push(row.line);
  }
  return groups;
}

/** Converts structured archive tags into editable drafts, preserving order. */
export function toTagDrafts(tags: readonly Pick<Tag, 'namespace' | 'text' | 'source'>[]): TagDraft[] {
  return tags.map((t) => {
    const draft: TagDraft = { namespace: (t.namespace ?? '').trim(), text: t.text };
    if (t.source) draft.source = t.source;
    return draft;
  });
}

/**
 * Filters tag stats into autocomplete candidates for `token`:
 * substring match against `ns:text` (raw or display-formatted), sorted by weight desc, capped at `limit`.
 */
export function filterTagStatCandidates(
  stats: readonly TagStat[],
  token: string,
  limit = 12,
  locale: Locale = getCurrentLocale()
): TagStat[] {
  const needle = token.trim().toLowerCase();
  if (!needle) return [];
  return stats
    .filter((t) => {
      const full = t.namespace ? `${t.namespace}:${t.text}` : t.text;
      const display = formatTagDisplayText(t.namespace, t.text);
      const fullDisplay = t.namespace ? `${t.namespace}:${display}` : display;
      return full.toLowerCase().includes(needle) || fullDisplay.toLowerCase().includes(needle);
    })
    .sort((a, b) => b.count - a.count || compareStrings(a.text, b.text, locale))
    .slice(0, limit);
}

export function formatTagQuery(namespace: string | null | undefined, text: string): string {
  const full = namespace ? `${namespace}:${text}` : text;
  if (/\s/.test(full)) {
    return `"${full}"$`;
  }
  return `${full}$`;
}

export function groupTagStatsByNamespace(
  stats: TagStat[],
  locale: Locale = getCurrentLocale()
): { namespace: string; tags: TagStat[] }[] {
  const map = new Map<string, TagStat[]>();
  for (const s of stats) {
    const ns = s.namespace && s.namespace.trim() !== '' ? s.namespace.trim() : 'other';
    const list = map.get(ns) ?? [];
    list.push(s);
    map.set(ns, list);
  }
  const priority = ['category', 'artist', 'group', 'parody', 'series', 'character', 'language', 'date_added', 'other'];
  return Array.from(map.entries())
    .map(([namespace, tags]) => ({
      namespace,
      tags:
        namespace === 'date_added'
          ? tags.sort((a, b) => {
              const na = /^\d{9,13}$/.test(a.text.trim()) ? Number(a.text.trim()) : -1;
              const nb = /^\d{9,13}$/.test(b.text.trim()) ? Number(b.text.trim()) : -1;
              if (nb !== na) return nb - na;
              return b.count - a.count || compareStrings(a.text, b.text, locale);
            })
          : tags.sort((a, b) => b.count - a.count || compareStrings(a.text, b.text, locale)),
    }))
    .sort((a, b) => {
      const ia = priority.indexOf(a.namespace);
      const ib = priority.indexOf(b.namespace);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.namespace.localeCompare(b.namespace);
    });
}

const NAMESPACE_LABEL_KEYS: Record<string, MessageKey> = {
  category: 'ns.category',
  artist: 'ns.artist',
  group: 'ns.group',
  parody: 'ns.parody',
  series: 'ns.series',
  character: 'ns.character',
  language: 'ns.language',
  female: 'ns.female',
  male: 'ns.male',
  source: 'ns.source',
  date_added: 'ns.date_added',
  other: 'ns.other',
};

export function extractCategoryStats(
  stats: readonly TagStat[],
  locale: Locale = getCurrentLocale()
): TagStat[] {
  return stats
    .filter((s) => s.namespace.trim().toLowerCase() === 'category' && s.text.trim() !== '')
    .sort((a, b) => b.count - a.count || compareStrings(a.text, b.text, locale));
}

export function namespaceLabel(ns: string, locale: Locale = getCurrentLocale()): string {
  const key = NAMESPACE_LABEL_KEYS[ns];
  return key ? translate(locale, key) : ns;
}
