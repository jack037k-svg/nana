import { useSyncExternalStore } from 'react';
import type { LanguageSetting, Locale } from '@/i18n/types';

export type { LanguageSetting, Locale };
export type ThemeMode = 'system' | 'light' | 'dark';
export type ViewMode = 'grid' | 'list';
export type ShelfThumbSize = 'sm' | 'md' | 'lg';
export type SidebarNavId = 'favorites' | 'artists' | 'history' | 'categories' | 'tankoubons' | 'tags';
export interface SidebarNavItemConfig {
  id: SidebarNavId;
  visible: boolean;
}
export type TagViewMode = 'single' | 'mosaic' | 'rows';
export type LibrarySortBy = 'random' | 'title' | 'lastread' | 'date_added' | 'artist';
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
  { id: 'favorites', visible: true },
  { id: 'artists', visible: true },
  { id: 'history', visible: true },
  { id: 'categories', visible: true },
  { id: 'tankoubons', visible: true },
  { id: 'tags', visible: true },
];

const VALID_SIDEBAR_NAV_IDS = new Set<string>(DEFAULT_SIDEBAR_NAV_ITEMS.map((item) => item.id));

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

export function detectBrowserLocale(
  languages?: readonly string[],
  language?: string
): Locale {
  const candidates: string[] = [];
  if (Array.isArray(languages)) {
    candidates.push(...languages);
  }
  if (language) {
    candidates.push(language);
  }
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
  gridColumnsMobile: 2 | 3;
  gridColumnsDesktop: 4 | 5 | 6 | 7;
  showRandomCarousel: boolean;
  showHomeContinue: boolean;
  showHomeRandom: boolean;
  showHomeNew: boolean;
  showHomeArtists: boolean;
  groupByTanks: boolean;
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
  autoScrollIntervalSec: number; // 1 - 30 sec per page/spread
  autoScrollVerticalMode: VerticalAutoScrollMode;
  autoScrollVerticalSpeed: number; // 20 - 240 px/sec in vertical mode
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
  gridColumnsMobile: 3,
  gridColumnsDesktop: 5,
  showRandomCarousel: true,
  showHomeContinue: true,
  showHomeRandom: true,
  showHomeNew: true,
  showHomeArtists: true,
  groupByTanks: true,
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
  autoScrollIntervalSec: 4,
  autoScrollVerticalMode: 'page',
  autoScrollVerticalSpeed: 60,
};

let currentSettings: NanaSettings = loadInitial();
const listeners = new Set<() => void>();

function normalizeSettings(parsed: Partial<NanaSettings> & Record<string, unknown>): NanaSettings {
  const {
    brightnessEnabled: _legacyBrightnessEnabled,
    brightness: _legacyBrightness,
    archiveModeOverrides: _legacyArchiveModeOverrides,
    ...rest
  } = parsed;

  return {
    ...DEFAULT_SETTINGS,
    ...rest,
    language: normalizeLanguage(parsed.language),
    shelfThumbSize: normalizeShelfThumbSize(parsed.shelfThumbSize),
    sidebarNavItems: normalizeSidebarNavItems(parsed.sidebarNavItems),
    fitMode: normalizeFitMode(parsed.fitMode),
    autoScrollVerticalMode: normalizeVerticalAutoScrollMode(parsed.autoScrollVerticalMode),
    verticalTapDirection: normalizeVerticalTapDirection(parsed.verticalTapDirection),
  };
}

function loadInitial(): NanaSettings {
  try {
    if (typeof localStorage === 'undefined') return normalizeSettings({});
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return normalizeSettings({});
    const parsed = JSON.parse(raw) as Partial<NanaSettings>;
    return normalizeSettings(parsed);
  } catch {
    return normalizeSettings({});
  }
}

function persist(next: NanaSettings) {
  currentSettings = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore quota errors
  }
  applyTheme(next.theme);
  applyLanguage(next.language);
  listeners.forEach((l) => l());
}

export function applyLanguage(language: LanguageSetting) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = resolveLocale(language);
}

export function getCurrentLocale(): Locale {
  return resolveLocale(currentSettings.language);
}

export function subscribeSettings(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function applyTheme(theme: ThemeMode) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const root = document.documentElement;
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', isDark);
}

export function updateSettings(patch: Partial<NanaSettings>) {
  persist(normalizeSettings({ ...currentSettings, ...patch }));
}

export function resetSettings() {
  persist(normalizeSettings({}));
}

export function exportSettingsJSON(): string {
  return JSON.stringify(currentSettings, null, 2);
}

export function importSettingsJSON(jsonText: string): boolean {
  try {
    const parsed = JSON.parse(jsonText) as Partial<NanaSettings> & Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    persist(normalizeSettings(parsed));
    return true;
  } catch {
    return false;
  }
}

export function useSettings(): NanaSettings {
  return useSyncExternalStore(subscribeSettings, () => currentSettings);
}

// Listen to OS theme & browser language changes when in 'system' mode
if (typeof window !== 'undefined') {
  applyTheme(currentSettings.theme);
  applyLanguage(currentSettings.language);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (currentSettings.theme === 'system') {
      applyTheme('system');
    }
  });
  window.addEventListener('languagechange', () => {
    if (currentSettings.language === 'system') {
      applyLanguage('system');
      listeners.forEach((l) => l());
    }
  });
}
