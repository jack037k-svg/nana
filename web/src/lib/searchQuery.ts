import { formatTagQuery, normalizeTagKey, TAG_NAMESPACE_RE } from './tags';

/**
 * Splits a search filter by unquoted whitespace (ASCII spaces, tabs, newlines,
 * and full-width spaces such as `\u3000`). Commas are literal characters.
 */
export function splitSearchTokens(raw: string): string[] {
  if (!raw) return [];
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (/\s/.test(ch) && !inQuotes) {
      const trimmed = current.trim();
      if (trimmed) tokens.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const trailing = current.trim();
  if (trailing) tokens.push(trailing);
  return tokens;
}

/**
 * Normalizes a search filter by collapsing whitespace separators into single
 * ASCII spaces while preserving quoted segments and literal commas.
 */
export function normalizeSearchFilter(raw: string): string {
  if (!raw) return '';
  return splitSearchTokens(raw).join(' ');
}

export interface SearchTagChip {
  key: string;
  namespace: string | null;
  text: string;
  exclude: boolean;
  rawToken: string;
}

export interface ParsedSearchQuery {
  chips: SearchTagChip[];
  freeText: string;
}

export interface ActiveSearchToken {
  prefixRaw: string;
  currentRaw: string;
  isNeg: boolean;
  token: string;
  isCompletedExact: boolean;
  isTyping: boolean;
}

interface ParsedTokenParts {
  key: string;
  namespace: string | null;
  text: string;
  exclude: boolean;
  exact: boolean;
}

function parseTokenParts(segment: string): ParsedTokenParts | null {
  let s = segment.trim();
  if (!s) return null;

  let exclude = false;
  if (s.startsWith('-')) {
    exclude = true;
    s = s.slice(1).trim();
  }

  let exact = false;
  if (s.endsWith('$')) {
    exact = true;
    s = s.slice(0, -1).trim();
  }

  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).trim();
  }
  if (!exact && s.endsWith('$')) {
    exact = true;
    s = s.slice(0, -1).trim();
  }
  if (!s) return null;

  const colonIdx = s.indexOf(':');
  if (colonIdx > 0) {
    const candNS = s.slice(0, colonIdx).trim();
    let candText = s.slice(colonIdx + 1).trim();
    if (TAG_NAMESPACE_RE.test(candNS) && candText) {
      if (candText.length >= 2 && candText.startsWith('"') && candText.endsWith('"')) {
        candText = candText.slice(1, -1).trim();
        if (!exact && candText.endsWith('$')) {
          exact = true;
          candText = candText.slice(0, -1).trim();
        }
        if (!candText) return null;
      }
      const namespace = candNS.toLowerCase();
      return {
        key: normalizeTagKey(namespace, candText),
        namespace,
        text: candText,
        exclude,
        exact,
      };
    }
  }

  return {
    key: normalizeTagKey(null, s),
    namespace: null,
    text: s,
    exclude,
    exact,
  };
}

export function createSearchTagChip(
  namespace: string | null | undefined,
  text: string,
  exclude = false
): SearchTagChip {
  const cleanNs = (namespace ?? '').trim().toLowerCase() || null;
  const cleanText = text.trim();
  return {
    key: normalizeTagKey(cleanNs, cleanText),
    namespace: cleanNs,
    text: cleanText,
    exclude,
    rawToken: (exclude ? '-' : '') + formatTagQuery(cleanNs, cleanText),
  };
}

/**
 * Parses an exact-match search token (trailing `$`) into a chip object.
 * Free-text keywords and partial terms return `null`.
 */
export function parseChipToken(token: string): SearchTagChip | null {
  const parts = parseTokenParts(token);
  if (!parts || !parts.exact) return null;
  return createSearchTagChip(parts.namespace, parts.text, parts.exclude);
}

/**
 * Splits a search query string into confirmed exact-tag chips and remaining
 * free-text input.
 */
export function parseSearchQueryToChips(raw: string): ParsedSearchQuery {
  const chips: SearchTagChip[] = [];
  const freeTokens: string[] = [];

  for (const token of splitSearchTokens(raw)) {
    const chip = parseChipToken(token);
    if (chip) {
      const existingIdx = chips.findIndex((c) => c.key === chip.key);
      if (existingIdx >= 0) {
        chips[existingIdx] = chip;
      } else {
        chips.push(chip);
      }
    } else {
      freeTokens.push(token);
    }
  }

  return {
    chips,
    freeText: freeTokens.join(' '),
  };
}

/**
 * Serializes chips and free text back into a normalized space-separated query.
 */
export function serializeSearchQuery(chips: readonly SearchTagChip[], freeText: string): string {
  const parts = chips.map((c) => c.rawToken);
  const freeTokens = splitSearchTokens(freeText);
  return [...parts, ...freeTokens].join(' ');
}

/**
 * Ensures a chip exists with the specified exclusion polarity (updating polarity
 * in place if already present instead of toggling it off).
 */
export function upsertSearchTagChip(
  chips: readonly SearchTagChip[],
  namespace: string | null | undefined,
  text: string,
  exclude = false
): SearchTagChip[] {
  const nextChip = createSearchTagChip(namespace, text, exclude);
  const existingIdx = chips.findIndex((c) => c.key === nextChip.key);
  if (existingIdx >= 0) {
    const copy = chips.slice();
    copy[existingIdx] = nextChip;
    return copy;
  }
  return [...chips, nextChip];
}

/**
 * Toggles a tag chip: removes if already present with the same polarity, flips
 * polarity if present with opposite polarity, or appends if absent.
 */
export function toggleSearchTagChip(
  chips: readonly SearchTagChip[],
  namespace: string | null | undefined,
  text: string,
  exclude = false
): SearchTagChip[] {
  const nextChip = createSearchTagChip(namespace, text, exclude);
  const existingIdx = chips.findIndex((c) => c.key === nextChip.key);
  if (existingIdx >= 0) {
    const existing = chips[existingIdx];
    const copy = chips.slice();
    if (existing.exclude === exclude) {
      copy.splice(existingIdx, 1);
    } else {
      copy[existingIdx] = nextChip;
    }
    return copy;
  }
  return [...chips, nextChip];
}

/**
 * Inspects the trailing unquoted whitespace-delimited token inside `freeText`
 * to drive tag autocomplete suggestions.
 */
export function getActiveSearchToken(freeText: string): ActiveSearchToken {
  let lastUnquotedSpace = -1;
  let inQuotes = false;

  for (let i = 0; i < freeText.length; i++) {
    const ch = freeText[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (/\s/.test(ch) && !inQuotes) {
      lastUnquotedSpace = i;
    }
  }

  const prefixRaw = lastUnquotedSpace >= 0 ? freeText.slice(0, lastUnquotedSpace) : '';
  const currentRaw = lastUnquotedSpace >= 0 ? freeText.slice(lastUnquotedSpace + 1) : freeText;
  const trimmedStart = currentRaw.trimStart();
  const isNeg = trimmedStart.startsWith('-');
  const afterNeg = (isNeg ? trimmedStart.slice(1) : trimmedStart).trimStart();
  const unquoted = afterNeg.startsWith('"')
    ? inQuotes
      ? afterNeg.slice(1)
      : afterNeg.slice(1).replace(/"\s*$/, '')
    : afterNeg;
  const token = unquoted.trim().toLowerCase();
  const isCompletedExact =
    token.length > 0 &&
    (/\$\s*$/.test(currentRaw) || (!inQuotes && /"\s*$/.test(currentRaw) && trimmedStart.length >= 2));

  return {
    prefixRaw,
    currentRaw,
    isNeg,
    token,
    isCompletedExact,
    isTyping: token.length > 0 && !isCompletedExact,
  };
}

/**
 * Removes only the trailing active token from `freeText`, keeping any preceding
 * free-text keywords intact.
 */
export function removeActiveSearchToken(freeText: string): string {
  const ctx = getActiveSearchToken(freeText);
  return normalizeSearchFilter(ctx.prefixRaw);
}

/**
 * Extracts canonical tag keys across all tokens in a space-separated query.
 */
export function getAppliedTagKeys(raw: string): Set<string> {
  const keys = new Set<string>();
  for (const segment of splitSearchTokens(raw)) {
    const parts = parseTokenParts(segment);
    if (parts) keys.add(parts.key);
  }
  return keys;
}
