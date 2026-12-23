import * as v from 'valibot';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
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
import { createRawJsonStorage, getWebStorage } from './rawJsonStorage';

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

const SIDEBAR_NAV_ID_LIST = ['books', 'favorites', 'artists', 'history', 'tags'] as const;
const sidebarNavIdSchema = v.picklist(SIDEBAR_NAV_ID_LIST);

const themeSchema = v.fallback(v.picklist(['system', 'light', 'dark']), 'system');
const viewModeSchema = v.fallback(v.picklist(['grid', 'list']), 'grid');
const shelfThumbSizeSchema = v.fallback(v.picklist(['sm', 'md', 'lg']), 'sm');
const tagViewModeSchema = v.fallback(
  v.pipe(
    v.picklist(['list', 'single', 'rows', 'mosaic']),
    v.transform((val): TagViewMode => (val === 'mosaic' ? 'single' : val))
  ),
  'single'
);
const tagSortBySchema = v.fallback(v.picklist(['count', 'name', 'random']), 'count');
const librarySortBySchema = v.picklist([
  'random',
  'title',
  'lastread',
  'date_added',
  'artist',
  'favorited',
]);
const sortOrderSchema = v.picklist(['asc', 'desc']);
const readingModeSchema = v.fallback(
  v.picklist([
    'single-rtl',
    'single-ltr',
    'spread-rtl',
    'spread-ltr',
    'vertical',
    'vertical-gapless',
  ]),
  'single-ltr'
);
const fitModeSchema = v.fallback(
  v.pipe(
    v.picklist(['contain', 'width', 'height', 'original']),
    v.transform((val): FitMode => (val === 'original' ? 'contain' : val))
  ),
  'contain'
);
const verticalAutoScrollModeSchema = v.fallback(v.picklist(['continuous', 'page']), 'page');
const verticalTapDirectionSchema = v.fallback(v.picklist(['horizontal', 'vertical']), 'horizontal');
const mobileColsSchema = v.fallback(v.union([v.literal(2), v.literal(3)]), 3);
const desktopColsSchema = v.fallback(
  v.union([v.literal(4), v.literal(5), v.literal(6), v.literal(7)]),
  5
);

function clampedIntSchema(min: number, max: number, fallback: number) {
  return v.fallback(
    v.pipe(
      v.number(),
      v.finite(),
      v.transform((n) => Math.min(max, Math.max(min, Math.round(n))))
    ),
    fallback
  );
}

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
  return v.parse(shelfThumbSizeSchema, value);
}

export function normalizeTagViewMode(value: unknown): TagViewMode {
  return v.parse(tagViewModeSchema, value);
}

export function normalizeVerticalAutoScrollMode(value: unknown): VerticalAutoScrollMode {
  return v.parse(verticalAutoScrollModeSchema, value);
}

export function normalizeFitMode(value: unknown): FitMode {
  return v.parse(fitModeSchema, value);
}

export function normalizeVerticalTapDirection(value: unknown): VerticalTapDirection {
  return v.parse(verticalTapDirectionSchema, value);
}

export function normalizeSidebarNavItems(raw: unknown): SidebarNavItemConfig[] {
  const result: SidebarNavItemConfig[] = [];
  const seen = new Set<SidebarNavId>();

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const candidate = entry as { id?: unknown; visible?: unknown };
      const parsedId = v.safeParse(sidebarNavIdSchema, candidate.id);
      if (!parsedId.success) continue;
      const id = parsedId.output;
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

const settingsFieldsSchema = v.object({
  theme: themeSchema,
  language: v.fallback(v.pipe(v.unknown(), v.transform(normalizeLanguage)), 'system'),
  viewMode: viewModeSchema,
  shelfThumbSize: shelfThumbSizeSchema,
  sidebarNavItems: v.fallback(
    v.pipe(v.unknown(), v.transform(normalizeSidebarNavItems)),
    () => DEFAULT_SIDEBAR_NAV_ITEMS.map((item) => ({ ...item }))
  ),
  tagViewMode: tagViewModeSchema,
  tagSortBy: tagSortBySchema,
  librarySortBy: v.fallback(librarySortBySchema, DEFAULT_SETTINGS.librarySortBy),
  librarySortOrder: v.fallback(sortOrderSchema, DEFAULT_SETTINGS.librarySortOrder),
  favoritesSortBy: v.fallback(librarySortBySchema, DEFAULT_SETTINGS.favoritesSortBy),
  favoritesSortOrder: v.fallback(sortOrderSchema, DEFAULT_SETTINGS.favoritesSortOrder),
  gridColumnsMobile: mobileColsSchema,
  gridColumnsDesktop: desktopColsSchema,
  readingMode: readingModeSchema,
  fitMode: fitModeSchema,
  spreadCoverOffset: v.fallback(v.boolean(), DEFAULT_SETTINGS.spreadCoverOffset),
  autoSingleWidePage: v.fallback(v.boolean(), DEFAULT_SETTINGS.autoSingleWidePage),
  preloadBehind: clampedIntSchema(0, 10, DEFAULT_SETTINGS.preloadBehind),
  preloadAhead: clampedIntSchema(0, 15, DEFAULT_SETTINGS.preloadAhead),
  keepScreenAwake: v.fallback(v.boolean(), DEFAULT_SETTINGS.keepScreenAwake),
  autoFullscreen: v.fallback(v.boolean(), DEFAULT_SETTINGS.autoFullscreen),
  showPageIndicator: v.fallback(v.boolean(), DEFAULT_SETTINGS.showPageIndicator),
  tapTurnEnabled: v.fallback(v.boolean(), DEFAULT_SETTINGS.tapTurnEnabled),
  verticalTapDirection: verticalTapDirectionSchema,
  autoScrollVerticalMode: verticalAutoScrollModeSchema,
});

function normalizeSettings(raw: unknown): NanaSettings {
  const parsed =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const fields = v.parse(settingsFieldsSchema, parsed);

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
    ...fields,
    autoScrollIntervalPresets,
    autoScrollIntervalPresetIndex,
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

const useSettingsStore = create<NanaSettings>()(
  persist(() => normalizeSettings({}), {
    name: STORAGE_KEY,
    storage: createRawJsonStorage<NanaSettings>({
      kind: 'local',
      deserialize: normalizeSettings,
    }),
    merge: (persisted, current) => normalizeSettings(persisted ?? current),
  })
);

useSettingsStore.subscribe((next) => {
  applyTheme(next.theme);
  applyLanguage(next.language);
});

export function getCurrentLocale(): Locale {
  return resolveLocale(useSettingsStore.getState().language);
}

export function subscribeSettings(cb: () => void): () => void {
  return useSettingsStore.subscribe(cb);
}

export function updateSettings(patch: Partial<NanaSettings>) {
  useSettingsStore.setState((prev) => normalizeSettings({ ...prev, ...patch }), true);
}

export function resetSettings() {
  useSettingsStore.setState(normalizeSettings({}), true);
}

export function exportSettingsJSON(): string {
  return JSON.stringify(useSettingsStore.getState(), null, 2);
}

export function importSettingsJSON(jsonText: string): boolean {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    useSettingsStore.setState(normalizeSettings(parsed), true);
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
  useSettingsStore.setState(normalizeSettings(useSettingsStore.getState()), true);
}

export function useSettings(): NanaSettings {
  return useSettingsStore();
}

export function useSetting<K extends keyof NanaSettings>(key: K): NanaSettings[K] {
  return useSettingsStore((state) => state[key]);
}

// Listen to OS theme & browser language changes when in 'system' mode
if (typeof window !== 'undefined') {
  const initial = useSettingsStore.getState();
  applyTheme(initial.theme);
  applyLanguage(initial.language);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (useSettingsStore.getState().theme === 'system') {
      applyTheme('system');
    }
  });
  window.addEventListener('languagechange', () => {
    if (useSettingsStore.getState().language === 'system') {
      applyLanguage('system');
      useSettingsStore.setState((s) => ({ ...s }), true);
    }
  });
}
