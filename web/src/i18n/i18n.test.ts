import { beforeAll, describe, expect, it, vi } from 'vitest';
import { detectBrowserLocale, normalizeLanguage, resolveLocale } from '@/stores/settings';
import { en } from './en';
import { ja } from './ja';
import { ko } from './ko';
import { zhCN } from './zh-CN';
import { zhTW } from './zh-TW';
import {
  formatCount,
  interpolate,
  loadAllLocales,
  translate,
  translateErrorMessage,
  type Locale,
  type MessageKey,
} from './index';

beforeAll(() => loadAllLocales());

const ALL_LOCALES: readonly Locale[] = ['en', 'ja', 'zh-CN', 'zh-TW', 'ko'];
const ALL_DICTS: Record<Locale, Record<MessageKey, string>> = {
  en,
  ja,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  ko,
};

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('i18n dictionaries integrity', () => {
  it('has identical key sets and non-empty translations across all 5 locales', () => {
    const enKeys = Object.keys(en).sort();

    for (const locale of ALL_LOCALES) {
      const dict = ALL_DICTS[locale];
      expect(Object.keys(dict).sort(), `key set mismatch for ${locale}`).toEqual(enKeys);

      for (const key of enKeys as MessageKey[]) {
        expect(dict[key].trim().length, `empty ${locale} translation for ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('uses identical interpolation placeholders across all 5 locales for every key', () => {
    for (const key of Object.keys(en) as MessageKey[]) {
      const enParams = extractPlaceholders(en[key]);
      for (const locale of ALL_LOCALES) {
        const localeParams = extractPlaceholders(ALL_DICTS[locale][key]);
        expect(localeParams, `placeholder mismatch in ${locale} for ${key}`).toEqual(enParams);
      }
    }
  });

  it('preserves native autonyms for language picker options in every locale', () => {
    for (const locale of ALL_LOCALES) {
      const dict = ALL_DICTS[locale];
      expect(dict['language.en']).toBe('English');
      expect(dict['language.ja']).toBe('日本語');
      expect(dict['language.zhCN']).toBe('简体中文');
      expect(dict['language.zhTW']).toBe('繁體中文');
      expect(dict['language.ko']).toBe('한국어');
    }
  });

  it('keeps Korean translations free of 받침-dependent particles directly after dynamic placeholders', () => {
    // Disallow 을/를/이/가/은/는/으로/로/와/과 immediately following `{placeholder}` or `"{placeholder}"`
    // (Note: `{count}` is always numeric/classifier-suffixed like `3개`, so only check non-count dynamic placeholders)
    const unsafeParticleRe = /\{(?!count\b)[a-zA-Z0-9_]+\}"?(?:을|를|이|가|은|는|으로|로|와|과)(?=\s|$|[.,!?)])/;
    for (const key of Object.keys(ko) as MessageKey[]) {
      expect(unsafeParticleRe.test(ko[key]), `unsafe Korean particle in ${key}: ${ko[key]}`).toBe(false);
    }
  });

  it('keeps Taiwan Traditional Chinese free of common Mainland calques', () => {
    const mainlandTerms = ['屏幕', '滚动', '默认', '加载', '文件', '重置', '撤销', '跳转', '信息', '软件', '列表'];
    for (const key of Object.keys(zhTW) as MessageKey[]) {
      for (const term of mainlandTerms) {
        expect(zhTW[key].includes(term), `Mainland term "${term}" found in zh-TW ${key}: ${zhTW[key]}`).toBe(false);
      }
    }
  });
});

describe('locale detection and resolution', () => {
  it('normalizes canonical locales, regional/script aliases, and falls back to system', () => {
    expect(normalizeLanguage('system')).toBe('system');
    expect(normalizeLanguage('en')).toBe('en');
    expect(normalizeLanguage('ja')).toBe('ja');
    expect(normalizeLanguage('zh-CN')).toBe('zh-CN');
    expect(normalizeLanguage('zh-TW')).toBe('zh-TW');
    expect(normalizeLanguage('ko')).toBe('ko');

    // Aliases & case normalization
    expect(normalizeLanguage('zh-hans')).toBe('zh-CN');
    expect(normalizeLanguage('zh-Hans-CN')).toBe('zh-CN');
    expect(normalizeLanguage('zh-SG')).toBe('zh-CN');
    expect(normalizeLanguage('zh')).toBe('zh-CN');
    expect(normalizeLanguage('zh-hant')).toBe('zh-TW');
    expect(normalizeLanguage('zh-Hant-TW')).toBe('zh-TW');
    expect(normalizeLanguage('zh-HK')).toBe('zh-TW');
    expect(normalizeLanguage('zh_MO')).toBe('zh-TW');
    expect(normalizeLanguage('ko-KR')).toBe('ko');
    expect(normalizeLanguage('ja-JP')).toBe('ja');
    expect(normalizeLanguage('en-GB')).toBe('en');

    expect(normalizeLanguage('fr')).toBe('system');
    expect(normalizeLanguage(undefined)).toBe('system');
  });

  it('detects browser locale using preference order across all 5 locales and falls back to en', () => {
    expect(detectBrowserLocale(['ja-JP', 'en-US'])).toBe('ja');
    expect(detectBrowserLocale(['en-US', 'ja-JP'])).toBe('en');
    expect(detectBrowserLocale(['zh-CN', 'en-US'])).toBe('zh-CN');
    expect(detectBrowserLocale(['zh-SG', 'en-US'])).toBe('zh-CN');
    expect(detectBrowserLocale(['zh-Hans', 'en-US'])).toBe('zh-CN');
    expect(detectBrowserLocale(['zh'])).toBe('zh-CN');
    expect(detectBrowserLocale(['zh-TW', 'zh-CN'])).toBe('zh-TW');
    expect(detectBrowserLocale(['zh-HK', 'en-US'])).toBe('zh-TW');
    expect(detectBrowserLocale(['zh-MO'])).toBe('zh-TW');
    expect(detectBrowserLocale(['zh-Hant-HK', 'en-US'])).toBe('zh-TW');
    expect(detectBrowserLocale(['ko-KR', 'en-US'])).toBe('ko');
    expect(detectBrowserLocale(['fr-FR', 'ko'])).toBe('ko');
    expect(detectBrowserLocale(['fr-FR', 'ja'])).toBe('ja');
    expect(detectBrowserLocale(['fr-FR', 'de-DE'])).toBe('en');
    expect(detectBrowserLocale([], 'zh-TW')).toBe('zh-TW');
    expect(detectBrowserLocale([], 'ko-KR')).toBe('ko');
    expect(detectBrowserLocale([], 'ja-JP')).toBe('ja');
    expect(detectBrowserLocale([], 'en-GB')).toBe('en');
    expect(detectBrowserLocale([], '')).toBe('en');
  });

  it('resolves all explicit locale overrides directly', () => {
    for (const locale of ALL_LOCALES) {
      expect(resolveLocale(locale)).toBe(locale);
    }
  });
});

describe('translation, interpolation, pluralization, and API errors', () => {
  it('interpolates named parameters cleanly across locales', () => {
    expect(interpolate('Hello {name}, count={count}', { name: 'nana', count: 3 })).toBe('Hello nana, count=3');
    expect(translate('ja', 'nav.themeChanged', { theme: 'ダーク' })).toBe('テーマ: ダーク');
    expect(translate('en', 'nav.themeChanged', { theme: 'Dark' })).toBe('Theme: Dark');
    expect(translate('zh-CN', 'nav.themeChanged', { theme: '深色' })).toBe('主题：深色');
    expect(translate('zh-TW', 'nav.themeChanged', { theme: '深色' })).toBe('主題：深色');
    expect(translate('ko', 'nav.themeChanged', { theme: '다크' })).toBe('테마: 다크');
  });

  it('formats nav.totalBooks consistently with formatCount across all 5 locales', () => {
    expect(translate('en', 'nav.totalBooks', { count: formatCount('book', 1200, 'en') })).toBe('1,200 books total');
    expect(translate('ja', 'nav.totalBooks', { count: formatCount('book', 1200, 'ja') })).toBe('全 1,200 冊');
    expect(translate('zh-CN', 'nav.totalBooks', { count: formatCount('book', 1200, 'zh-CN') })).toBe('共 1,200 本');
    expect(translate('zh-TW', 'nav.totalBooks', { count: formatCount('book', 1200, 'zh-TW') })).toBe('共 1,200 本');
    expect(translate('ko', 'nav.totalBooks', { count: formatCount('book', 1200, 'ko') })).toBe('총 1,200권');
  });

  it('formats singular/plural and localized counts naturally in all 5 locales', () => {
    expect(formatCount('book', 1, 'en')).toBe('1 book');
    expect(formatCount('book', 2, 'en')).toBe('2 books');
    expect(formatCount('book', 0, 'en')).toBe('0 books');
    expect(formatCount('book', 1200, 'en')).toBe('1,200 books');
    expect(formatCount('book', 1200, 'ja')).toBe('1,200 冊');
    expect(formatCount('book', 1200, 'zh-CN')).toBe('1,200 本');
    expect(formatCount('book', 1200, 'zh-TW')).toBe('1,200 本');
    expect(formatCount('book', 1200, 'ko')).toBe('1,200권');

    expect(formatCount('bookPlus', 100, 'en')).toBe('100+ books');
    expect(formatCount('bookPlus', 100, 'ja')).toBe('100+ 冊');
    expect(formatCount('bookPlus', 100, 'zh-CN')).toBe('100+ 本');
    expect(formatCount('bookPlus', 100, 'zh-TW')).toBe('100+ 本');
    expect(formatCount('bookPlus', 100, 'ko')).toBe('100+권');

    expect(formatCount('item', 1, 'en')).toBe('1 item');
    expect(formatCount('item', 3, 'en')).toBe('3 items');
    expect(formatCount('item', 3, 'ja')).toBe('3 件');
    expect(formatCount('item', 3, 'zh-CN')).toBe('3 项');
    expect(formatCount('item', 3, 'zh-TW')).toBe('3 項');
    expect(formatCount('item', 3, 'ko')).toBe('3개');

    expect(formatCount('volume', 1, 'en')).toBe('1 vol');
    expect(formatCount('volume', 4, 'en')).toBe('4 vols');
    expect(formatCount('volume', 4, 'ja')).toBe('4 巻');
    expect(formatCount('volume', 4, 'zh-CN')).toBe('4 卷');
    expect(formatCount('volume', 4, 'zh-TW')).toBe('4 卷');
    expect(formatCount('volume', 4, 'ko')).toBe('4권');

    expect(formatCount('page', 1, 'en')).toBe('1 page');
    expect(formatCount('page', 4, 'en')).toBe('4 pages');
    expect(formatCount('page', 4, 'ja')).toBe('4 ページ');
    expect(formatCount('page', 4, 'zh-CN')).toBe('4 页');
    expect(formatCount('page', 4, 'zh-TW')).toBe('4 頁');
    expect(formatCount('page', 4, 'ko')).toBe('4페이지');

    expect(formatCount('column', 1, 'en')).toBe('1 col');
    expect(formatCount('column', 3, 'en')).toBe('3 cols');
    expect(formatCount('column', 3, 'ja')).toBe('3列');
    expect(formatCount('column', 3, 'zh-CN')).toBe('3 列');
    expect(formatCount('column', 3, 'zh-TW')).toBe('3 欄');
    expect(formatCount('column', 3, 'ko')).toBe('3열');

    expect(formatCount('second', 4, 'en')).toBe('4 s');
    expect(formatCount('second', 4, 'ja')).toBe('4 秒');
    expect(formatCount('second', 4, 'zh-CN')).toBe('4 秒');
    expect(formatCount('second', 4, 'zh-TW')).toBe('4 秒');
    expect(formatCount('second', 4, 'ko')).toBe('4초');
  });

  it('translates known API error messages into all 5 target locales', () => {
    expect(translateErrorMessage(new Error('not found'), 'common.failed', 'ja')).toBe('対象が見つかりませんでした');
    expect(translateErrorMessage(new Error('not found'), 'common.failed', 'en')).toBe('Item not found');
    expect(translateErrorMessage(new Error('not found'), 'common.failed', 'zh-CN')).toBe('未找到目标内容');
    expect(translateErrorMessage(new Error('not found'), 'common.failed', 'zh-TW')).toBe('找不到項目');
    expect(translateErrorMessage(new Error('not found'), 'common.failed', 'ko')).toBe('항목을 찾을 수 없습니다');

    expect(
      translateErrorMessage(new Error('invalid CBZ/ZIP archive: bad header'), 'common.failed', 'ja')
    ).toBe('不正な CBZ/ZIP アーカイブです: bad header');
    expect(
      translateErrorMessage(new Error('invalid CBZ/ZIP archive: bad header'), 'common.failed', 'zh-CN')
    ).toBe('无效的 CBZ/ZIP 归档文件: bad header');
    expect(
      translateErrorMessage(new Error('invalid CBZ/ZIP archive: bad header'), 'common.failed', 'zh-TW')
    ).toBe('無效的 CBZ/ZIP 壓縮檔: bad header');
    expect(
      translateErrorMessage(new Error('invalid CBZ/ZIP archive: bad header'), 'common.failed', 'ko')
    ).toBe('올바르지 않은 CBZ/ZIP 아카이브입니다: bad header');

    expect(translateErrorMessage(null, 'common.failed', 'ja')).toBe('失敗しました');
    expect(translateErrorMessage(null, 'common.failed', 'en')).toBe('Operation failed');
    expect(translateErrorMessage(null, 'common.failed', 'zh-CN')).toBe('操作失败');
    expect(translateErrorMessage(null, 'common.failed', 'zh-TW')).toBe('操作失敗');
    expect(translateErrorMessage(null, 'common.failed', 'ko')).toBe('작업에 실패했습니다');

    expect(
      translateErrorMessage(new Error('archive contains no supported image pages'), 'common.failed', 'en')
    ).toBe('Archive contains no supported image pages');
    expect(
      translateErrorMessage(new Error('invalid input: archive contains no supported image pages'), 'common.failed', 'ja')
    ).toBe('アーカイブに対応する画像ページが含まれていません');
    expect(
      translateErrorMessage(new Error('invalid input: invalid CBZ/ZIP archive: bad header'), 'common.failed', 'ja')
    ).toBe('不正な CBZ/ZIP アーカイブです: bad header');
    expect(
      translateErrorMessage(Object.assign(new Error('conflict'), { code: 'conflict' }), 'common.failed', 'en')
    ).toBe('Request conflicts with current state');
    expect(
      translateErrorMessage(Object.assign(new Error('conflict'), { code: 'conflict' }), 'common.failed', 'ja')
    ).toBe('現在の状態と競合するため処理できません');
  });

  it('formats missing archive purge messages without doubled classifiers across all 5 locales', () => {
    const forbidden: Record<Locale, string> = {
      en: 'items missing archives',
      ja: '件 件',
      ko: '개 항목',
      'zh-CN': '项 缺失',
      'zh-TW': '項 遺失',
    };
    for (const locale of ALL_LOCALES) {
      const count = formatCount('item', 3, locale);
      const confirmMsg = translate(locale, 'settings.missingPurgeAllConfirm', { count });
      const doneMsg = translate(locale, 'settings.missingPurged', { count });
      expect(confirmMsg).toContain(count);
      expect(doneMsg).toContain(count);
      expect(confirmMsg).not.toContain(forbidden[locale]);
      expect(doneMsg).not.toContain(forbidden[locale]);
    }
    expect(translate('en', 'settings.missingPurged', { count: formatCount('item', 3, 'en') })).toBe(
      'Removed missing archives (3 items)'
    );
    expect(translate('ko', 'settings.missingPurged', { count: formatCount('item', 3, 'ko') })).toBe(
      '누락된 아카이브 3개를 삭제했습니다'
    );
    expect(translate('zh-CN', 'settings.missingPurged', { count: formatCount('item', 3, 'zh-CN') })).toBe(
      '已删除缺失作品（3 项）'
    );
    expect(translate('zh-TW', 'settings.missingPurged', { count: formatCount('item', 3, 'zh-TW') })).toBe(
      '已刪除遺失作品（3 項）'
    );
  });
});

describe('runtime locale loading resilience', () => {
  it('keeps the previous loaded locale active during chunk load and retries after failure', async () => {
    vi.resetModules();

    let resolveKo!: (dict: Record<MessageKey, string>) => void;
    let attempt = 0;

    vi.doMock('./ko', () => ({
      get ko() {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('network glitch');
        }
        return new Promise<Record<MessageKey, string>>((resolve) => {
          resolveKo = resolve;
        });
      },
    }));

    try {
      const settingsMod = await import('@/stores/settings');
      const i18nMod = await import('./index');

      settingsMod.updateSettings({ language: 'ja' });
      await i18nMod.ensureLocaleLoaded('ja');
      expect(i18nMod.t('common.close')).toBe(ja['common.close']);

      // First attempt rejects; inflight map is cleared and ja stays active (no English FOUT).
      settingsMod.updateSettings({ language: 'ko' });
      await expect(i18nMod.ensureLocaleLoaded('ko')).rejects.toThrow('network glitch');
      expect(i18nMod.t('common.close')).toBe(ja['common.close']);

      // Second attempt stays on ja until resolved, then switches cleanly to ko.
      const retryPromise = i18nMod.ensureLocaleLoaded('ko');
      await new Promise((r) => setTimeout(r, 0));
      expect(i18nMod.t('common.close')).toBe(ja['common.close']);
      resolveKo(ko);
      await retryPromise;
      expect(i18nMod.t('common.close')).toBe(ko['common.close']);
    } finally {
      vi.doUnmock('./ko');
      vi.resetModules();
    }
  });
});
