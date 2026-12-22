import { useSyncExternalStore } from 'react';
import type { LanguageSetting, Locale } from '@/i18n/types';
import {
  AUTO_SCROLL_INTERVAL_CONFIG,
  AUTO_SCROLL_SPEED_CONFIG,
  DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS,
  DEFAULT_AUTO_SCROLL_PRESET_INDEX,
  DEFAULT_AUTO_SCROLL_SPEED_PRESETS,
  findNearestPresetIndex,
  normalizeAutoScrollPresetIndex,
  normalizeAutoScrollPresets,
  type AutoScrollPresetIndex,
  type AutoScrollPresetTuple,
} from '@/lib/autoScrollPresets';
import { createStorageStore, getWebStorage } from './storageStore';

export type { AutoScrollPresetIndex, AutoScrollPresetTuple, LanguageSetting, Locale };
export type ThemeMode = 'system' | 'light' | 'dark';
export type ViewMode = 'grid' | 'list';
export type ShelfThumbSize = 'sm' | 'md' | 'lg';
export type SidebarNavId = 'books' | 'favorites' | 'artists' | 'history' | 'tags';
export interface SidebarNavItemConfig {
  id: SidebarNavId;
  visible: boolean;
}
export type TagViewMode = 'list' | 'single' | 'rows';
export type LibrarySortBy = 'random' | 'title' | 'lastread' | 'date_added' | 'artist' | 'favorited';
export type SortOrder = 'asc' | 'desc';
export type TagSortBy = 'count' | 'name' | 'random';
export type ReadingMode =
  | 'single-rtl'
  | 'single-ltr'
  | 'spread-rtl'
  | 'spread-ltr'
  | 'vertical'
  | 'vertical-gapless';
export type VerticalAutoScrollMode = 'continuous' | 'page';
export type VerticalTapDirection = 'horizontal' | 'vertical';
export type FitMode = 'contain' | 'width' | 'height';

export const DEFAULT_SIDEBAR_NAV_ITEMS: readonly SidebarNavItemConfig[] = [
  { id: 'books', visible: true },
  { id: 'favorites', visible: true },
  { id: 'artists', visible: true },
  { id: 'history', visible: true },
  { id: 'tags', visible: true },
];

const VALID_SIDEBAR_NAV_IDS = new Set<string>(DEFAULT_SIDEBAR_NAV_ITEMS.map((item) => item.id));
const VALID_THEMES = new Set<ThemeMode>(['system', 'light', 'dark']);
const VALID_VIEW_MODES = new Set<ViewMode>(['grid', 'list']);
const VALID_TAG_VIEW_MODES = new Set<TagViewMode>(['list', 'single', 'rows']);
const VALID_TAG_SORT_BY = new Set<TagSortBy>(['count', 'name', 'random']);
const VALID_LIBRARY_SORT_BY = new Set<LibrarySortBy>(['random', 'title', 'lastread', 'date_added', 'artist', 'favorited']);
const VALID_SORT_ORDERS = new Set<SortOrder>(['asc', 'desc']);
const VALID_READING_MODES = new Set<ReadingMode>([
  'single-rtl',
  'single-ltr',
  'spread-rtl',
  'spread-ltr',
  'vertical',
  'vertical-gapless',
]);
const VALID_MOBILE_COLS = new Set<2 | 3>([2, 3]);
const VALID_DESKTOP_COLS = new Set<4 | 5 | 6 | 7>([4, 5, 6, 7]);

function matchLocaleTag(raw: string): Locale | null {
  const lower = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!lower) return null;
  if (
    lower === 'zh-tw' ||
    lower === 'zh-hk' ||
    lower === 'zh-mo' ||
    lower === 'zh-hant' ||
    lower.startsWith('zh-hant-') ||
    lower.startsWith('zh-tw-') ||
    lower.startsWith('zh-hk-') ||
    lower.startsWith('zh-mo-')
  ) {
    return 'zh-TW';
  }
  if (lower === 'zh' || lower.startsWith('zh-')) {
    return 'zh-CN';
  }
  if (lower === 'ja' || lower.startsWith('ja-')) return 'ja';
  if (lower === 'ko' || lower.startsWith('ko-')) return 'ko';
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  return null;
}

export function normalizeLanguage(value: unknown): LanguageSetting {
  if (typeof value !== 'string') return 'system';
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === 'system') return 'system';
  return matchLocaleTag(trimmed) ?? 'system';
}

export function detectBrowserLocale(languages?: readonly string[], language?: string): Locale {
  const candidates: string[] = [];
  if (Array.isArray(languages)) candidates.push(...languages);
  if (language) candidates.push(language);
  for (const raw of candidates) {
    const matched = matchLocaleTag(raw);
    if (matched) return matched;
  }
  return 'en';
}

export function resolveLocale(setting: LanguageSetting): Locale {
  if (setting !== 'system') return setting;
  if (typeof navigator === 'undefined') return 'en';
  return detectBrowserLocale(navigator.languages, navigator.language);
}

export function normalizeShelfThumbSize(value: unknown): ShelfThumbSize {
  return value === 'sm' || value === 'md' || value === 'lg' ? value : 'sm';
}

export function normalizeTagViewMode(value: unknown): TagViewMode {
  if (value === 'mosaic') return 'single';
  return pickFromSet(value, VALID_TAG_VIEW_MODES, DEFAULT_SETTINGS.tagViewMode);
}

export function normalizeVerticalAutoScrollMode(value: unknown): VerticalAutoScrollMode {
  return value === 'page' || value === 'continuous' ? value : 'page';
}

export function normalizeFitMode(value: unknown): FitMode {
  return value === 'contain' || value === 'width' || value === 'height' ? value : 'contain';
}

export function normalizeVerticalTapDirection(value: unknown): VerticalTapDirection {
  return value === 'horizontal' || value === 'vertical' ? value : 'horizontal';
}

export function normalizeSidebarNavItems(raw: unknown): SidebarNavItemConfig[] {
  const result: SidebarNavItemConfig[] = [];
  const seen = new Set<SidebarNavId>();

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const candidate = entry as { id?: unknown; visible?: unknown };
      if (typeof candidate.id !== 'string' || !VALID_SIDEBAR_NAV_IDS.has(candidate.id)) continue;
      const id = candidate.id as SidebarNavId;
      if (seen.has(id)) continue;
      seen.add(id);
      result.push({
        id,
        visible: typeof candidate.visible === 'boolean' ? candidate.visible : true,
      });
    }
  }

  for (const fallback of DEFAULT_SIDEBAR_NAV_ITEMS) {
    if (!seen.has(fallback.id)) {
      seen.add(fallback.id);
      result.push({ ...fallback });
    }
  }

  return result;
}

function pickFromSet<T>(value: unknown, valid: ReadonlySet<T>, fallback: T): T {
  return valid.has(value as T) ? (value as T) : fallback;
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function pickClampedInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export interface NanaSettings {
  theme: ThemeMode;
  language: LanguageSetting;
  viewMode: ViewMode;
  shelfThumbSize: ShelfThumbSize;
  sidebarNavItems: SidebarNavItemConfig[];
  tagViewMode: TagViewMode;
  tagSortBy: TagSortBy;
  librarySortBy: LibrarySortBy;
  librarySortOrder: SortOrder;
  favoritesSortBy: LibrarySortBy;
  favoritesSortOrder: SortOrder;
  gridColumnsMobile: 2 | 3;
  gridColumnsDesktop: 4 | 5 | 6 | 7;
  // Reader settings
  readingMode: ReadingMode;
  fitMode: FitMode;
  spreadCoverOffset: boolean;
  autoSingleWidePage: boolean;
  preloadBehind: number;
  preloadAhead: number;
  keepScreenAwake: boolean;
  autoFullscreen: boolean;
  showPageIndicator: boolean;
  tapTurnEnabled: boolean;
  verticalTapDirection: VerticalTapDirection;
  autoScrollIntervalPresets: AutoScrollPresetTuple;
  autoScrollIntervalPresetIndex: AutoScrollPresetIndex;
  autoScrollVerticalMode: VerticalAutoScrollMode;
  autoScrollVerticalSpeedPresets: AutoScrollPresetTuple;
  autoScrollVerticalSpeedPresetIndex: AutoScrollPresetIndex;
}

const STORAGE_KEY = 'nana.settings.v1';

export const DEFAULT_SETTINGS: NanaSettings = {
  theme: 'system',
  language: 'system',
  viewMode: 'grid',
  shelfThumbSize: 'sm',
  sidebarNavItems: DEFAULT_SIDEBAR_NAV_ITEMS.map((item) => ({ ...item })),
  tagViewMode: 'single',
  tagSortBy: 'count',
  librarySortBy: 'random',
  librarySortOrder: 'asc',
  favoritesSortBy: 'favorited',
  favoritesSortOrder: 'desc',
  gridColumnsMobile: 3,
  gridColumnsDesktop: 5,
  readingMode: 'single-ltr',
  fitMode: 'contain',
  spreadCoverOffset: true,
  autoSingleWidePage: true,
  preloadBehind: 2,
  preloadAhead: 4,
  keepScreenAwake: true,
  autoFullscreen: false,
  showPageIndicator: true,
  tapTurnEnabled: true,
  verticalTapDirection: 'horizontal',
  autoScrollIntervalPresets: [...DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS],
  autoScrollIntervalPresetIndex: DEFAULT_AUTO_SCROLL_PRESET_INDEX,
  autoScrollVerticalMode: 'page',
  autoScrollVerticalSpeedPresets: [...DEFAULT_AUTO_SCROLL_SPEED_PRESETS],
  autoScrollVerticalSpeedPresetIndex: DEFAULT_AUTO_SCROLL_PRESET_INDEX,
};

function normalizeSettings(raw: unknown): NanaSettings {
  const parsed =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const autoScrollIntervalPresets = normalizeAutoScrollPresets(
    parsed.autoScrollIntervalPresets,
    AUTO_SCROLL_INTERVAL_CONFIG,
    DEFAULT_AUTO_SCROLL_INTERVAL_PRESETS
  );
  const autoScrollIntervalPresetIndex: AutoScrollPresetIndex =
    parsed.autoScrollIntervalPresetIndex !== undefined
      ? normalizeAutoScrollPresetIndex(
          parsed.autoScrollIntervalPresetIndex,
          DEFAULT_SETTINGS.autoScrollIntervalPresetIndex
        )
      : typeof parsed.autoScrollIntervalSec === 'number' && Number.isFinite(parsed.autoScrollIntervalSec)
        ? findNearestPresetIndex(autoScrollIntervalPresets, parsed.autoScrollIntervalSec)
        : DEFAULT_SETTINGS.autoScrollIntervalPresetIndex;

  const autoScrollVerticalSpeedPresets = normalizeAutoScrollPresets(
    parsed.autoScrollVerticalSpeedPresets,
    AUTO_SCROLL_SPEED_CONFIG,
    DEFAULT_AUTO_SCROLL_SPEED_PRESETS
  );
  const autoScrollVerticalSpeedPresetIndex: AutoScrollPresetIndex =
    parsed.autoScrollVerticalSpeedPresetIndex !== undefined
      ? normalizeAutoScrollPresetIndex(
          parsed.autoScrollVerticalSpeedPresetIndex,
          DEFAULT_SETTINGS.autoScrollVerticalSpeedPresetIndex
        )
      : typeof parsed.autoScrollVerticalSpeed === 'number' && Number.isFinite(parsed.autoScrollVerticalSpeed)
        ? parsed.autoScrollVerticalSpeed === 60
          ? DEFAULT_SETTINGS.autoScrollVerticalSpeedPresetIndex
          : findNearestPresetIndex(autoScrollVerticalSpeedPresets, parsed.autoScrollVerticalSpeed)
        : DEFAULT_SETTINGS.autoScrollVerticalSpeedPresetIndex;

  return {
    theme: pickFromSet(parsed.theme, VALID_THEMES, DEFAULT_SETTINGS.theme),
    language: normalizeLanguage(parsed.language),
    viewMode: pickFromSet(parsed.viewMode, VALID_VIEW_MODES, DEFAULT_SETTINGS.viewMode),
    shelfThumbSize: normalizeShelfThumbSize(parsed.shelfThumbSize),
    sidebarNavItems: normalizeSidebarNavItems(parsed.sidebarNavItems),
    tagViewMode: normalizeTagViewMode(parsed.tagViewMode),
    tagSortBy: pickFromSet(parsed.tagSortBy, VALID_TAG_SORT_BY, DEFAULT_SETTINGS.tagSortBy),
    librarySortBy: pickFromSet(parsed.librarySortBy, VALID_LIBRARY_SORT_BY, DEFAULT_SETTINGS.librarySortBy),
    librarySortOrder: pickFromSet(parsed.librarySortOrder, VALID_SORT_ORDERS, DEFAULT_SETTINGS.librarySortOrder),
    favoritesSortBy: pickFromSet(parsed.favoritesSortBy, VALID_LIBRARY_SORT_BY, DEFAULT_SETTINGS.favoritesSortBy),
    favoritesSortOrder: pickFromSet(parsed.favoritesSortOrder, VALID_SORT_ORDERS, DEFAULT_SETTINGS.favoritesSortOrder),
    gridColumnsMobile: pickFromSet(parsed.gridColumnsMobile, VALID_MOBILE_COLS, DEFAULT_SETTINGS.gridColumnsMobile),
    gridColumnsDesktop: pickFromSet(parsed.gridColumnsDesktop, VALID_DESKTOP_COLS, DEFAULT_SETTINGS.gridColumnsDesktop),
    readingMode: pickFromSet(parsed.readingMode, VALID_READING_MODES, DEFAULT_SETTINGS.readingMode),
    fitMode: normalizeFitMode(parsed.fitMode),
    spreadCoverOffset: pickBool(parsed.spreadCoverOffset, DEFAULT_SETTINGS.spreadCoverOffset),
    autoSingleWidePage: pickBool(parsed.autoSingleWidePage, DEFAULT_SETTINGS.autoSingleWidePage),
    preloadBehind: pickClampedInt(parsed.preloadBehind, 0, 10, DEFAULT_SETTINGS.preloadBehind),
    preloadAhead: pickClampedInt(parsed.preloadAhead, 0, 15, DEFAULT_SETTINGS.preloadAhead),
    keepScreenAwake: pickBool(parsed.keepScreenAwake, DEFAULT_SETTINGS.keepScreenAwake),
    autoFullscreen: pickBool(parsed.autoFullscreen, DEFAULT_SETTINGS.autoFullscreen),
    showPageIndicator: pickBool(parsed.showPageIndicator, DEFAULT_SETTINGS.showPageIndicator),
    tapTurnEnabled: pickBool(parsed.tapTurnEnabled, DEFAULT_SETTINGS.tapTurnEnabled),
    verticalTapDirection: normalizeVerticalTapDirection(parsed.verticalTapDirection),
    autoScrollIntervalPresets,
    autoScrollIntervalPresetIndex,
    autoScrollVerticalMode: normalizeVerticalAutoScrollMode(parsed.autoScrollVerticalMode),
    autoScrollVerticalSpeedPresets,
    autoScrollVerticalSpeedPresetIndex,
  };
}

export function applyLanguage(language: LanguageSetting) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = resolveLocale(language);
}

export function applyTheme(theme: ThemeMode) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const root = document.documentElement;
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', isDark);
}

const settingsStore = createStorageStore<NanaSettings>({
  key: STORAGE_KEY,
  deserialize: normalizeSettings,
  onChange: (next) => {
    applyTheme(next.theme);
    applyLanguage(next.language);
  },
});

export function getCurrentLocale(): Locale {
  return resolveLocale(settingsStore.get().language);
}

export function subscribeSettings(cb: () => void): () => void {
  return settingsStore.subscribe(cb);
}

export function updateSettings(patch: Partial<NanaSettings>) {
  settingsStore.set(normalizeSettings({ ...settingsStore.get(), ...patch }));
}

export function resetSettings() {
  settingsStore.set(normalizeSettings({}));
}

export function exportSettingsJSON(): string {
  return JSON.stringify(settingsStore.get(), null, 2);
}

export function importSettingsJSON(jsonText: string): boolean {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    settingsStore.set(normalizeSettings(parsed));
    return true;
  } catch {
    return false;
  }
}

export interface LegacyHomeShelfFlags {
  showRandomCarousel?: boolean;
  showHomeContinue?: boolean;
  showHomeRandom?: boolean;
  showHomeNew?: boolean;
  showHomeArtists?: boolean;
}

const LEGACY_HOME_FLAG_KEYS = [
  'showRandomCarousel',
  'showHomeContinue',
  'showHomeRandom',
  'showHomeNew',
  'showHomeArtists',
] as const;

/**
 * Reads legacy device-local home shelf visibility flags left behind by pre-Phase-2
 * builds in `localStorage` so they can be migrated once into server-synced preferences.
 */
export function readLegacyHomeShelfFlags(): LegacyHomeShelfFlags | null {
  const storage = getWebStorage('local');
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const flags: LegacyHomeShelfFlags = {};
    let found = false;
    for (const key of LEGACY_HOME_FLAG_KEYS) {
      if (typeof record[key] === 'boolean') {
        flags[key] = record[key] as boolean;
        found = true;
      }
    }
    return found ? flags : null;
  } catch {
    return null;
  }
}

/**
 * Rewrites normalized settings to `localStorage` to strip migrated legacy home flags.
 */
export function clearLegacyHomeShelfFlags() {
  settingsStore.set(normalizeSettings(settingsStore.get()));
}

export function useSettings(): NanaSettings {
  return settingsStore.useStore();
}

export function useSetting<K extends keyof NanaSettings>(key: K): NanaSettings[K] {
  return useSyncExternalStore(
    settingsStore.subscribe,
    () => settingsStore.get()[key],
    () => DEFAULT_SETTINGS[key]
  );
}

// Listen to OS theme & browser language changes when in 'system' mode
if (typeof window !== 'undefined') {
  const initial = settingsStore.get();
  applyTheme(initial.theme);
  applyLanguage(initial.language);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (settingsStore.get().theme === 'system') {
      applyTheme('system');
    }
  });
  window.addEventListener('languagechange', () => {
    if (settingsStore.get().language === 'system') {
      applyLanguage('system');
      settingsStore.emit();
    }
  });
}
