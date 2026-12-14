import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SIDEBAR_NAV_ITEMS,
  exportSettingsJSON,
  importSettingsJSON,
  normalizeFitMode,
  normalizeLanguage,
  normalizeShelfThumbSize,
  normalizeSidebarNavItems,
  normalizeVerticalAutoScrollMode,
  normalizeVerticalTapDirection,
  resetSettings,
  updateSettings,
} from './settings';

describe('settings normalization and persistence', () => {
  beforeEach(() => {
    resetSettings();
  });

  it('normalizes shelfThumbSize to sm/md/lg with sm default', () => {
    expect(normalizeShelfThumbSize('sm')).toBe('sm');
    expect(normalizeShelfThumbSize('md')).toBe('md');
    expect(normalizeShelfThumbSize('lg')).toBe('lg');
    expect(normalizeShelfThumbSize('xl')).toBe('sm');
    expect(normalizeShelfThumbSize(undefined)).toBe('sm');
  });

  it('normalizes sidebarNavItems by preserving order, dropping invalid/duplicates, and appending missing defaults', () => {
    const normalized = normalizeSidebarNavItems([
      { id: 'tags', visible: false },
      { id: 'unknown', visible: true },
      { id: 'favorites', visible: true },
      { id: 'tags', visible: true }, // duplicate ignored
      { id: 'history' }, // missing visible defaults to true
    ]);

    expect(normalized).toEqual([
      { id: 'tags', visible: false },
      { id: 'favorites', visible: true },
      { id: 'history', visible: true },
      { id: 'artists', visible: true },
      { id: 'categories', visible: true },
      { id: 'tankoubons', visible: true },
    ]);
  });

  it('falls back to default sidebar items for non-array input', () => {
    expect(normalizeSidebarNavItems(null)).toEqual(DEFAULT_SIDEBAR_NAV_ITEMS);
  });

  it('round-trips shelfThumbSize and sidebarNavItems via JSON export/import', () => {
    updateSettings({
      shelfThumbSize: 'lg',
      sidebarNavItems: [
        { id: 'tags', visible: true },
        { id: 'favorites', visible: false },
      ],
    });

    const exported = exportSettingsJSON();
    resetSettings();

    expect(importSettingsJSON(exported)).toBe(true);
    const parsed = JSON.parse(exportSettingsJSON());
    expect(parsed.shelfThumbSize).toBe('lg');
    expect(parsed.sidebarNavItems[0]).toEqual({ id: 'tags', visible: true });
    expect(parsed.sidebarNavItems[1]).toEqual({ id: 'favorites', visible: false });
    expect(parsed.sidebarNavItems).toHaveLength(DEFAULT_SIDEBAR_NAV_ITEMS.length);
  });

  it('normalizes autoScrollVerticalMode and verticalTapDirection with page/horizontal defaults and JSON round-trip', () => {
    expect(DEFAULT_SETTINGS.autoScrollVerticalMode).toBe('page');
    expect(DEFAULT_SETTINGS.verticalTapDirection).toBe('horizontal');

    expect(normalizeVerticalAutoScrollMode('continuous')).toBe('continuous');
    expect(normalizeVerticalAutoScrollMode('page')).toBe('page');
    expect(normalizeVerticalAutoScrollMode('invalid')).toBe('page');
    expect(normalizeVerticalAutoScrollMode(undefined)).toBe('page');

    expect(normalizeVerticalTapDirection('horizontal')).toBe('horizontal');
    expect(normalizeVerticalTapDirection('vertical')).toBe('vertical');
    expect(normalizeVerticalTapDirection('invalid')).toBe('horizontal');
    expect(normalizeVerticalTapDirection(undefined)).toBe('horizontal');

    updateSettings({
      readingMode: 'vertical-gapless',
      autoScrollVerticalMode: 'continuous',
      verticalTapDirection: 'vertical',
    });

    const exported = exportSettingsJSON();
    resetSettings();

    expect(importSettingsJSON(exported)).toBe(true);
    const parsed = JSON.parse(exportSettingsJSON());
    expect(parsed.readingMode).toBe('vertical-gapless');
    expect(parsed.autoScrollVerticalMode).toBe('continuous');
    expect(parsed.verticalTapDirection).toBe('vertical');
  });

  it('normalizes legacy fitMode original to contain and strips removed legacy keys on import', () => {
    expect(normalizeFitMode('contain')).toBe('contain');
    expect(normalizeFitMode('width')).toBe('width');
    expect(normalizeFitMode('height')).toBe('height');
    expect(normalizeFitMode('original')).toBe('contain');
    expect(normalizeFitMode(undefined)).toBe('contain');

    const legacyJson = JSON.stringify({
      fitMode: 'original',
      brightnessEnabled: true,
      brightness: 60,
      archiveModeOverrides: { abc123: 'spread-rtl' },
      readingMode: 'spread-rtl',
    });

    expect(importSettingsJSON(legacyJson)).toBe(true);
    const parsed = JSON.parse(exportSettingsJSON());
    expect(parsed.fitMode).toBe('contain');
    expect(parsed.readingMode).toBe('spread-rtl');
    expect(parsed.brightnessEnabled).toBeUndefined();
    expect(parsed.brightness).toBeUndefined();
    expect(parsed.archiveModeOverrides).toBeUndefined();
  });

  it('normalizes language setting across all 5 locales and round-trips via JSON export/import', () => {
    expect(DEFAULT_SETTINGS.language).toBe('system');
    expect(normalizeLanguage('ja')).toBe('ja');
    expect(normalizeLanguage('en')).toBe('en');
    expect(normalizeLanguage('zh-CN')).toBe('zh-CN');
    expect(normalizeLanguage('zh-TW')).toBe('zh-TW');
    expect(normalizeLanguage('ko')).toBe('ko');
    expect(normalizeLanguage('zh-HK')).toBe('zh-TW');
    expect(normalizeLanguage('zh-Hans')).toBe('zh-CN');
    expect(normalizeLanguage('system')).toBe('system');
    expect(normalizeLanguage('es')).toBe('system');

    for (const lang of ['en', 'ja', 'zh-CN', 'zh-TW', 'ko'] as const) {
      updateSettings({ language: lang });
      const exported = exportSettingsJSON();
      resetSettings();

      expect(importSettingsJSON(exported)).toBe(true);
      const parsed = JSON.parse(exportSettingsJSON());
      expect(parsed.language).toBe(lang);
    }
  });

  it('rejects invalid enum/boolean/numeric values and clamps ranges on import', () => {
    const malformed = JSON.stringify({
      theme: 'neon',
      viewMode: 'table',
      readingMode: '3d',
      gridColumnsMobile: 99,
      gridColumnsDesktop: 1,
      groupByTanks: 'yes',
      autoScrollIntervalSec: 999,
      autoScrollVerticalSpeed: 5,
      preloadAhead: -10,
      unknownExtraField: 'drop-me',
    });

    expect(importSettingsJSON(malformed)).toBe(true);
    const parsed = JSON.parse(exportSettingsJSON());
    expect(parsed.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(parsed.viewMode).toBe(DEFAULT_SETTINGS.viewMode);
    expect(parsed.readingMode).toBe(DEFAULT_SETTINGS.readingMode);
    expect(parsed.gridColumnsMobile).toBe(DEFAULT_SETTINGS.gridColumnsMobile);
    expect(parsed.gridColumnsDesktop).toBe(DEFAULT_SETTINGS.gridColumnsDesktop);
    expect(parsed.groupByTanks).toBe(DEFAULT_SETTINGS.groupByTanks);
    expect(parsed.autoScrollIntervalSec).toBe(30);
    expect(parsed.autoScrollVerticalSpeed).toBe(20);
    expect(parsed.preloadAhead).toBe(0);
    expect(parsed.unknownExtraField).toBeUndefined();
  });
});
