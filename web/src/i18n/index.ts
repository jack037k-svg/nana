import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getCurrentLocale, subscribeSettings } from '@/stores/settings';
import { en, type MessageKey } from './en';
import type { CountUnit, LanguageSetting, Locale, MessageParams } from './types';

export type { CountUnit, LanguageSetting, Locale, MessageKey, MessageParams };

type ExtractPlaceholders<S extends string> =
  S extends `${string}{${infer Param}}${infer Rest}`
    ? Param | ExtractPlaceholders<Rest>
    : never;

export type TranslateArgs<K extends MessageKey> =
  [MessageKey] extends [K]
    ? [params?: MessageParams]
    : [ExtractPlaceholders<(typeof en)[K]>] extends [never]
      ? [params?: MessageParams]
      : [params: Record<ExtractPlaceholders<(typeof en)[K]>, string | number>];

const DICTIONARIES: Partial<Record<Locale, Record<MessageKey, string>>> = {
  en,
};

const LOCALE_LOADERS: Partial<Record<Locale, () => Promise<Record<MessageKey, string>>>> = {
  ja: () => import('./ja').then((m) => m.ja),
  ko: () => import('./ko').then((m) => m.ko),
  'zh-CN': () => import('./zh-CN').then((m) => m.zhCN),
  'zh-TW': () => import('./zh-TW').then((m) => m.zhTW),
};

const inflightLoads = new Map<Locale, Promise<void>>();
let lastLoadedLocale: Locale = 'en';
let localeVersion = 0;
const localeListeners = new Set<() => void>();

function resolveEffectiveLocale(requested: Locale): Locale {
  return DICTIONARIES[requested] ? requested : lastLoadedLocale;
}

function subscribeLocaleVersion(cb: () => void): () => void {
  localeListeners.add(cb);
  return () => {
    localeListeners.delete(cb);
  };
}

function getLocaleVersion(): number {
  return localeVersion;
}

export function ensureLocaleLoaded(locale: Locale): Promise<void> {
  if (DICTIONARIES[locale]) {
    if (getCurrentLocale() === locale) lastLoadedLocale = locale;
    return Promise.resolve();
  }
  const loader = LOCALE_LOADERS[locale];
  if (!loader) return Promise.resolve();

  const existing = inflightLoads.get(locale);
  if (existing) return existing;

  const promise = loader()
    .then((dict) => {
      DICTIONARIES[locale] = dict;
      if (getCurrentLocale() === locale) lastLoadedLocale = locale;
      localeVersion += 1;
      localeListeners.forEach((cb) => cb());
    })
    .finally(() => {
      inflightLoads.delete(locale);
    });

  inflightLoads.set(locale, promise);
  return promise;
}

export async function loadAllLocales(): Promise<void> {
  await Promise.all((Object.keys(LOCALE_LOADERS) as Locale[]).map((loc) => ensureLocaleLoaded(loc)));
}

if (typeof window !== 'undefined') {
  subscribeSettings(() => {
    const next = getCurrentLocale();
    if (DICTIONARIES[next]) {
      lastLoadedLocale = next;
      return;
    }
    void ensureLocaleLoaded(next).catch(() => {
      // Keep lastLoadedLocale active; next switch or reload can retry.
    });
  });
}

const BCP47_LOCALE: Record<Locale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  ko: 'ko-KR',
};

const numberFormatters = new Map<Locale, Intl.NumberFormat>();
const collators = new Map<Locale, Intl.Collator>();

function getNumberFormatter(locale: Locale): Intl.NumberFormat {
  let fmt = numberFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(BCP47_LOCALE[locale]);
    numberFormatters.set(locale, fmt);
  }
  return fmt;
}

function getCollator(locale: Locale): Intl.Collator {
  let col = collators.get(locale);
  if (!col) {
    col = new Intl.Collator(BCP47_LOCALE[locale]);
    collators.set(locale, col);
  }
  return col;
}

export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return String(params[key]);
    }
    return match;
  });
}

export function translate<K extends MessageKey>(
  locale: Locale,
  key: K,
  ...args: TranslateArgs<K>
): string {
  const template = DICTIONARIES[locale]?.[key] ?? en[key];
  return interpolate(template, args[0]);
}

export function t<K extends MessageKey>(key: K, ...args: TranslateArgs<K>): string {
  return translate(resolveEffectiveLocale(getCurrentLocale()), key, ...args);
}

export function formatNumber(value: number, locale: Locale = getCurrentLocale()): string {
  if (Number.isInteger(value) && value >= -999 && value <= 999) {
    return String(value);
  }
  return getNumberFormatter(locale).format(value);
}

export function compareStrings(a: string, b: string, locale: Locale = getCurrentLocale()): number {
  return getCollator(locale).compare(a, b);
}

export function formatCount(unit: CountUnit, count: number, locale: Locale = getCurrentLocale()): string {
  const num = formatNumber(count, locale);
  switch (locale) {
    case 'ja':
      switch (unit) {
        case 'book':
          return `${num} 冊`;
        case 'bookPlus':
          return `${num}+ 冊`;
        case 'item':
          return `${num} 件`;
        case 'volume':
          return `${num} 巻`;
        case 'page':
          return `${num} ページ`;
        case 'column':
          return `${count}列`;
        case 'second':
          return `${count} 秒`;
      }
    case 'zh-CN':
      switch (unit) {
        case 'book':
          return `${num} 本`;
        case 'bookPlus':
          return `${num}+ 本`;
        case 'item':
          return `${num} 项`;
        case 'volume':
          return `${num} 卷`;
        case 'page':
          return `${num} 页`;
        case 'column':
          return `${count} 列`;
        case 'second':
          return `${count} 秒`;
      }
    case 'zh-TW':
      switch (unit) {
        case 'book':
          return `${num} 本`;
        case 'bookPlus':
          return `${num}+ 本`;
        case 'item':
          return `${num} 項`;
        case 'volume':
          return `${num} 卷`;
        case 'page':
          return `${num} 頁`;
        case 'column':
          return `${count} 欄`;
        case 'second':
          return `${count} 秒`;
      }
    case 'ko':
      switch (unit) {
        case 'book':
          return `${num}권`;
        case 'bookPlus':
          return `${num}+권`;
        case 'item':
          return `${num}개`;
        case 'volume':
          return `${num}권`;
        case 'page':
          return `${num}페이지`;
        case 'column':
          return `${count}열`;
        case 'second':
          return `${count}초`;
      }
    case 'en': {
      const singular = count === 1;
      switch (unit) {
        case 'book':
          return singular ? `${num} book` : `${num} books`;
        case 'bookPlus':
          return `${num}+ books`;
        case 'item':
          return singular ? `${num} item` : `${num} items`;
        case 'volume':
          return singular ? `${num} vol` : `${num} vols`;
        case 'page':
          return singular ? `${num} page` : `${num} pages`;
        case 'column':
          return singular ? `${num} col` : `${num} cols`;
        case 'second':
          return `${count} s`;
      }
    }
  }
}

const EXACT_API_ERROR_KEYS: Record<string, MessageKey> = {
  'not found': 'api.err.notFound',
  'page must be >= 1': 'api.err.pageMinOne',
  'missing file field': 'api.err.missingFile',
  'unsupported file type (only .cbz and .zip are supported)': 'api.err.unsupportedFileType',
  'archive contains no supported image pages': 'api.err.emptyArchive',
  'job is not running': 'api.err.jobNotRunning',
  'invalid cache target': 'api.err.invalidCacheTarget',
  'interrupted by server restart': 'api.err.serverRestartInterrupted',
};

const PREFIX_API_ERROR_KEYS: readonly [string, MessageKey][] = [
  ['invalid CBZ/ZIP archive:', 'api.err.invalidArchive'],
];

const CODE_API_ERROR_KEYS: Record<string, MessageKey> = {
  validation_failed: 'api.err.validationFailed',
  invalid_request: 'api.err.invalidJson',
  not_found: 'api.err.notFound',
  archive_not_found: 'api.err.notFound',
  job_not_found: 'api.err.notFound',
  job_not_running: 'api.err.jobNotRunning',
  conflict: 'api.err.conflict',
  payload_too_large: 'api.err.payloadTooLarge',
  unsupported_media_type: 'api.err.unsupportedFileType',
};

export function translateErrorMessage(
  err: unknown,
  fallbackKey: MessageKey,
  locale: Locale = getCurrentLocale()
): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    const codeKey = CODE_API_ERROR_KEYS[err.code];
    // invalid_request falls through to detail-string matching below first,
    // so specific messages (missing file, unsupported type, ...) stay precise.
    if (codeKey && err.code !== 'invalid_request') return translate(locale, codeKey);
    if (err.code === 'internal_error') return translate(locale, fallbackKey);
  }
  const raw = err instanceof Error ? err.message.trim() : typeof err === 'string' ? err.trim() : '';
  if (!raw) {
    return translate(locale, fallbackKey);
  }
  const normalized = raw.startsWith('invalid input: ') ? raw.slice('invalid input: '.length).trim() : raw;
  const exactKey = EXACT_API_ERROR_KEYS[normalized];
  if (exactKey) {
    return translate(locale, exactKey);
  }
  for (const [prefix, key] of PREFIX_API_ERROR_KEYS) {
    if (normalized.startsWith(prefix)) {
      const detail = normalized.slice(prefix.length).trim();
      const base = translate(locale, key);
      return detail ? `${base}: ${detail}` : base;
    }
  }
  if (err && typeof err === 'object' && 'code' in err && err.code === 'invalid_request') {
    return translate(locale, 'api.err.invalidJson');
  }
  return raw;
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeSettings, getCurrentLocale);
}

export function useI18n() {
  const locale = useLocale();
  const version = useSyncExternalStore(subscribeLocaleVersion, getLocaleVersion);
  const effectiveLocale = resolveEffectiveLocale(locale);
  const tr = useCallback(
    <K extends MessageKey>(key: K, ...args: TranslateArgs<K>) => {
      void version;
      return translate(effectiveLocale, key, ...args);
    },
    [effectiveLocale, version]
  );
  const fmtNum = useCallback((value: number) => formatNumber(value, effectiveLocale), [effectiveLocale]);
  const cmpStr = useCallback(
    (a: string, b: string) => compareStrings(a, b, effectiveLocale),
    [effectiveLocale]
  );
  const fmtCount = useCallback(
    (unit: CountUnit, count: number) => formatCount(unit, count, effectiveLocale),
    [effectiveLocale]
  );
  const trErr = useCallback(
    (err: unknown, fallbackKey: MessageKey) => {
      void version;
      return translateErrorMessage(err, fallbackKey, effectiveLocale);
    },
    [effectiveLocale, version]
  );

  return useMemo(
    () => ({
      locale: effectiveLocale,
      t: tr,
      formatNumber: fmtNum,
      compareStrings: cmpStr,
      formatCount: fmtCount,
      translateError: trErr,
    }),
    [effectiveLocale, tr, fmtNum, cmpStr, fmtCount, trErr]
  );
}
