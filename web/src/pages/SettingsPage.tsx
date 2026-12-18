import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AppShell } from '@/components/AppShell';
import { ToggleRow } from '@/components/ToggleRow';
import { ReaderSettingsPanel } from '@/features/reader/ReaderSettingsPanel';
import { MAX_PREVIEW_PAGES } from '@/features/reader/ReaderSettingsPreviews';
import { DeviceBackupSection } from '@/features/settings/DeviceBackupSection';
import { DisplayPreviewSection } from '@/features/settings/DisplayPreviewSection';
import { LibraryManagementSection } from '@/features/settings/LibraryManagementSection';
import { TagConversionSection } from '@/features/settings/TagConversionSection';
import { useSessionScrollRestore } from '@/hooks/useSessionScrollRestore';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useDisplayPreviewArchives } from '@/queries/library';
import { useJobActions } from '@/stores/jobs';
import {
  DEFAULT_SIDEBAR_NAV_ITEMS,
  updateSettings,
  useSettings,
  type LanguageSetting,
  type ThemeMode,
} from '@/stores/settings';

export function SettingsPage() {
  useSessionScrollRestore(true);
  const settings = useSettings();
  const { t } = useI18n();
  const { notify } = useJobActions();

  const { data: previewSearch } = useDisplayPreviewArchives();
  const sampleArchiveId = useMemo(
    () => previewSearch?.items[0]?.id ?? '',
    [previewSearch]
  );
  const { data: sampleArchiveFiles } = useQuery({
    queryKey: queryKeys.archiveFiles(sampleArchiveId),
    queryFn: () => api.getArchiveFiles(sampleArchiveId),
    enabled: Boolean(sampleArchiveId),
    staleTime: 5 * 60_000,
  });
  const readerPreviewUrls = useMemo(
    () => (sampleArchiveFiles?.pages ?? []).slice(0, MAX_PREVIEW_PAGES).map((page) => page.url),
    [sampleArchiveFiles]
  );

  return (
    <AppShell title={t('nav.settings')}>
      <div className="mx-auto max-w-2xl space-y-5">
        {/* Display & Theme */}
        <section className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.appearanceHeading')}</h2>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold">{t('settings.themeLabel')}</div>
              <div className="text-xs text-[var(--fg-muted)]">{t('settings.themeDesc')}</div>
            </div>
            <select
              value={settings.theme}
              onChange={(e) => updateSettings({ theme: e.target.value as ThemeMode })}
              aria-label={t('settings.themeLabel')}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm"
            >
              <option value="system">{t('theme.system')}</option>
              <option value="light">{t('theme.light')}</option>
              <option value="dark">{t('theme.dark')}</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-[var(--border)] pt-3">
            <div>
              <div className="text-sm font-semibold">{t('language.label')}</div>
              <div className="text-xs text-[var(--fg-muted)]">{t('language.desc')}</div>
            </div>
            <select
              value={settings.language}
              onChange={(e) => updateSettings({ language: e.target.value as LanguageSetting })}
              aria-label={t('language.label')}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm"
            >
              <option value="system">{t('language.system')}</option>
              <option value="en">{t('language.en')}</option>
              <option value="ja">{t('language.ja')}</option>
              <option value="zh-CN">{t('language.zhCN')}</option>
              <option value="zh-TW">{t('language.zhTW')}</option>
              <option value="ko">{t('language.ko')}</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-[var(--border)] pt-3">
            <div>
              <div className="text-sm font-semibold">{t('settings.sidebarMenuLabel')}</div>
              <div className="text-xs text-[var(--fg-muted)]">{t('settings.sidebarMenuDesc')}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                updateSettings({ sidebarNavItems: DEFAULT_SIDEBAR_NAV_ITEMS.map((item) => ({ ...item })) });
                notify(t('settings.sidebarMenuResetToast'));
              }}
              className="shrink-0 rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-xs font-semibold hover:bg-[var(--surface-3)]"
            >
              {t('settings.sidebarMenuReset')}
            </button>
          </div>

          <DisplayPreviewSection />
        </section>

        {/* Home Shelves */}
        <section className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.homeShelvesHeading')}</h2>

          <ToggleRow
            label={t('settings.showHomeShelves')}
            desc={t('settings.showHomeShelvesDesc')}
            checked={settings.showRandomCarousel}
            onChange={(v) => updateSettings({ showRandomCarousel: v })}
          />

          {settings.showRandomCarousel && (
            <div className="space-y-3.5 border-t border-[var(--border)] pt-3.5">
              <ToggleRow
                label={t('settings.homeContinue')}
                desc={t('settings.homeContinueDesc')}
                checked={settings.showHomeContinue}
                onChange={(v) => updateSettings({ showHomeContinue: v })}
              />
              <ToggleRow
                label={t('settings.homeRandom')}
                desc={t('settings.homeRandomDesc')}
                checked={settings.showHomeRandom}
                onChange={(v) => updateSettings({ showHomeRandom: v })}
              />
              <ToggleRow
                label={t('settings.homeNew')}
                desc={t('settings.homeNewDesc')}
                checked={settings.showHomeNew}
                onChange={(v) => updateSettings({ showHomeNew: v })}
              />
              <ToggleRow
                label={t('settings.homeArtists')}
                desc={t('settings.homeArtistsDesc')}
                checked={settings.showHomeArtists}
                onChange={(v) => updateSettings({ showHomeArtists: v })}
              />
            </div>
          )}
        </section>

        {/* Reader settings */}
        <section className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.readerHeading')}</h2>
          <ReaderSettingsPanel previewUrls={readerPreviewUrls} />
        </section>

        {/* Tag Conversion & Merge */}
        <TagConversionSection />

        {/* Library Management Dashboard */}
        <LibraryManagementSection />

        {/* Backup / Restore local settings */}
        <DeviceBackupSection />
      </div>
    </AppShell>
  );
}
