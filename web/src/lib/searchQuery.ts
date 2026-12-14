import { formatTagQuery, normalizeTagKey } from './tags';

/**
 * Splits a LANraragi search filter by unquoted commas.
 * LANraragi's Search.pm uses `,` as the token delimiter while respecting `"..."` quotes.
 */
export function splitSearchTokens(raw: string): string[] {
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
    if (ch === ',' && !inQuotes) {
      tokens.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  tokens.push(current);
  return tokens;
}

/**
 * Normalizes a search filter before sending to LANraragi.
 * Trims surrounding whitespace on each comma-separated token and drops empty segments
 * so trailing spaces after `$` (e.g. `"language:japanese$ "`) do not break exact matching.
 */
export function normalizeSearchFilter(raw: string): string {
  if (!raw) return '';
  return splitSearchTokens(raw)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .join(', ');
}

export interface ActiveSearchToken {
  prefixRaw: string;
  currentRaw: string;
  isNeg: boolean;
  token: string;
  isCompletedExact: boolean;
  isTyping: boolean;
}

export function getActiveSearchToken(raw: string): ActiveSearchToken {
  let lastUnquotedComma = -1;
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      lastUnquotedComma = i;
    }
  }

  const prefixRaw = lastUnquotedComma >= 0 ? raw.slice(0, lastUnquotedComma) : '';
  const currentRaw = lastUnquotedComma >= 0 ? raw.slice(lastUnquotedComma + 1) : raw;
  const trimmedStart = currentRaw.trimStart();
  const isNeg = trimmedStart.startsWith('-');
  const token = (isNeg ? trimmedStart.slice(1) : trimmedStart).trim().toLowerCase();
  const isCompletedExact = token.length > 0 && (/\$\s*$/.test(currentRaw) || /"\s*$/.test(currentRaw));

  return {
    prefixRaw,
    currentRaw,
    isNeg,
    token,
    isCompletedExact,
    isTyping: token.length > 0 && !isCompletedExact,
  };
}

function parseTokenIdentity(segment: string): { key: string; isNeg: boolean } | null {
  let s = segment.trim();
  if (!s) return null;
  let isNeg = false;
  if (s.startsWith('-')) {
    isNeg = true;
    s = s.slice(1).trim();
  }
  if (s.endsWith('$')) {
    s = s.slice(0, -1).trim();
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1).trim();
  }
  if (!s) return null;
  const colonIdx = s.indexOf(':');
  if (colonIdx >= 0) {
    return {
      key: normalizeTagKey(s.slice(0, colonIdx), s.slice(colonIdx + 1)),
      isNeg,
    };
  }
  return {
    key: normalizeTagKey(null, s),
    isNeg,
  };
}

export function getAppliedTagKeys(raw: string): Set<string> {
  const keys = new Set<string>();
  for (const segment of splitSearchTokens(raw)) {
    const id = parseTokenIdentity(segment);
    if (id) keys.add(id.key);
  }
  return keys;
}

/**
 * Inserts a tag candidate or toggles a popular tag in LANraragi's comma-separated syntax.
 * Never appends a broken trailing space.
 */
export function toggleOrInsertTagQuery(
  raw: string,
  namespace: string | null | undefined,
  text: string,
  exclude = false
): string {
  const cleanNs = (namespace ?? '').trim() || null;
  const targetKey = normalizeTagKey(cleanNs, text);
  const ctx = getActiveSearchToken(raw);

  if (ctx.isTyping) {
    const useNeg = exclude || ctx.isNeg;
    const formatted = (useNeg ? '-' : '') + formatTagQuery(cleanNs, text);
    const prefixParts = splitSearchTokens(ctx.prefixRaw)
      .map((s) => s.trim())
      .filter(Boolean);

    const existingIdx = prefixParts.findIndex((seg) => parseTokenIdentity(seg)?.key === targetKey);
    if (existingIdx >= 0) {
      prefixParts[existingIdx] = formatted;
    } else {
      prefixParts.push(formatted);
    }
    return prefixParts.join(', ');
  }

  const parts = splitSearchTokens(raw)
    .map((s) => s.trim())
    .filter(Boolean);
  const formatted = (exclude ? '-' : '') + formatTagQuery(cleanNs, text);

  const existingIdx = parts.findIndex((seg) => parseTokenIdentity(seg)?.key === targetKey);
  if (existingIdx >= 0) {
    const existing = parseTokenIdentity(parts[existingIdx]);
    if (existing && existing.isNeg === exclude) {
      parts.splice(existingIdx, 1);
      return parts.join(', ');
    }
    parts[existingIdx] = formatted;
    return parts.join(', ');
  }

  parts.push(formatted);
  return parts.join(', ');
}
