import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getCurrentLocale, subscribeSettings } from '@/stores/settings';
import { en, type MessageKey } from './en';
import type { CountUnit, LanguageSetting, Locale, MessageParams } from './types';

export type { CountUnit, LanguageSetting, Locale, MessageKey, MessageParams };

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
let localeVersion = 0;
const localeListeners = new Set<() => void>();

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
  if (DICTIONARIES[locale]) return Promise.resolve();
  const loader = LOCALE_LOADERS[locale];
  if (!loader) return Promise.resolve();

  const existing = inflightLoads.get(locale);
  if (existing) return existing;

  const promise = loader()
    .then((dict) => {
      DICTIONARIES[locale] = dict;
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
    void ensureLocaleLoaded(getCurrentLocale());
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
    col = new Intl.Collator(locale);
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

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  const template = DICTIONARIES[locale]?.[key] ?? en[key];
  return interpolate(template, params);
}

export function t(key: MessageKey, params?: MessageParams): string {
  return translate(getCurrentLocale(), key, params);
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
          return `${count} cols`;
        case 'second':
          return `${count} s`;
      }
    }
  }
}

const EXACT_API_ERROR_KEYS: Record<string, MessageKey> = {
  'not found': 'api.err.notFound',
  'invalid json body': 'api.err.invalidJson',
  'invalid job id': 'api.err.invalidJobId',
  'invalid page': 'api.err.invalidPage',
  'page must be >= 1': 'api.err.pageMinOne',
  'missing page path': 'api.err.missingPagePath',
  'missing file field': 'api.err.missingFile',
  'unsupported file type (only .cbz and .zip are supported)': 'api.err.unsupportedFileType',
  'job is not running': 'api.err.jobNotRunning',
  'invalid cache target': 'api.err.invalidCacheTarget',
  'interrupted by server restart': 'api.err.serverRestartInterrupted',
};

const PREFIX_API_ERROR_KEYS: readonly [string, MessageKey][] = [
  ['invalid CBZ/ZIP archive:', 'api.err.invalidArchive'],
  ['failed to read archive pages:', 'api.err.readPagesFailed'],
  ['failed to generate thumbnail:', 'api.err.thumbFailed'],
  ['backup failed:', 'api.err.backupFailed'],
];

const CODE_API_ERROR_KEYS: Record<string, MessageKey> = {
  validation_failed: 'api.err.validationFailed',
  invalid_request: 'api.err.invalidJson',
  not_found: 'api.err.notFound',
  archive_not_found: 'api.err.notFound',
  job_not_found: 'api.err.notFound',
  job_not_running: 'api.err.jobNotRunning',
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
  const exactKey = EXACT_API_ERROR_KEYS[raw];
  if (exactKey) {
    return translate(locale, exactKey);
  }
  for (const [prefix, key] of PREFIX_API_ERROR_KEYS) {
    if (raw.startsWith(prefix)) {
      const detail = raw.slice(prefix.length).trim();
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
  const tr = useCallback(
    (key: MessageKey, params?: MessageParams) => translate(locale, key, params),
    [locale, version]
  );
  const fmtNum = useCallback((value: number) => formatNumber(value, locale), [locale]);
  const cmpStr = useCallback((a: string, b: string) => compareStrings(a, b, locale), [locale]);
  const fmtCount = useCallback((unit: CountUnit, count: number) => formatCount(unit, count, locale), [locale]);
  const trErr = useCallback(
    (err: unknown, fallbackKey: MessageKey) => translateErrorMessage(err, fallbackKey, locale),
    [locale, version]
  );

  return useMemo(
    () => ({
      locale,
      t: tr,
      formatNumber: fmtNum,
      compareStrings: cmpStr,
      formatCount: fmtCount,
      translateError: trErr,
    }),
    [locale, tr, fmtNum, cmpStr, fmtCount, trErr]
  );
}
