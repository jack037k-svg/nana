import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { Cloud, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ConfirmModal } from '@/components/ConfirmModal';
import { ReaderSettingsPanel } from '@/features/reader/ReaderSettingsPanel';
import { MAX_PREVIEW_PAGES } from '@/features/reader/ReaderSettingsPreviews';
import { DeviceBackupSection } from '@/features/settings/DeviceBackupSection';
import { DisplayPreviewSection } from '@/features/settings/DisplayPreviewSection';
import { LibraryManagementSection } from '@/features/settings/LibraryManagementSection';
import { TagConversionSection } from '@/features/settings/TagConversionSection';
import { useSessionScrollRestore } from '@/hooks/useSessionScrollRestore';
import { useI18n } from '@/i18n';
import { createDefaultHomePreferences } from '@/lib/homeShelves';
import { queryKeys } from '@/queries/keys';
import { useDisplayPreviewArchives, useHomePreferences } from '@/queries/library';
import { useUpdateHomePreferencesMutation } from '@/queries/mutations';
import { useJobActions } from '@/stores/jobs';
import { useOverlayActions } from '@/stores/overlays';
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
  const { openHomeEditor } = useOverlayActions();
  const [homeResetConfirmOpen, setHomeResetConfirmOpen] = useState(false);
  const { data: homePrefsData } = useHomePreferences(true);
  const updateHomePrefs = useUpdateHomePreferencesMutation();
  const homePrefs = homePrefsData ?? createDefaultHomePreferences();
  const visibleShelfCount = homePrefs.shelves.filter((s) => s.visible).length;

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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.homeShelvesHeading')}</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--fg-muted)]">
              <Cloud className="h-3 w-3" />
              <span>{t('homeEditor.syncedBadge')}</span>
            </span>
          </div>

          <p className="text-xs text-[var(--fg-muted)]">{t('settings.homeShelvesSummaryDesc')}</p>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div className="text-[11px] text-[var(--fg-muted)]">{t('settings.homeActiveShelves')}</div>
              <div className="mt-0.5 text-base font-bold tabular-nums">
                {visibleShelfCount}{' '}
                <span className="text-xs font-normal text-[var(--fg-muted)]">/ {homePrefs.shelves.length}</span>
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div className="text-[11px] text-[var(--fg-muted)]">{t('settings.homeAllBooksStatus')}</div>
              <div className="mt-0.5 text-base font-bold">
                {homePrefs.showAllBooks ? t('nav.show') : t('nav.hide')}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openHomeEditor()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white transition hover:opacity-90"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{t('homeEditor.editHome')}</span>
            </button>
            <button
              type="button"
              onClick={() => setHomeResetConfirmOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('common.reset')}</span>
            </button>
          </div>
          <ConfirmModal
            open={homeResetConfirmOpen}
            title={t('settings.homeShelvesHeading')}
            message={t('homeEditor.resetConfirm')}
            confirmLabel={t('common.reset')}
            tone="danger"
            onCancel={() => setHomeResetConfirmOpen(false)}
            onConfirm={() => {
              setHomeResetConfirmOpen(false);
              const def = createDefaultHomePreferences();
              updateHomePrefs.mutate({
                body: { showAllBooks: def.showAllBooks, shelves: def.shelves },
                toastMessage: t('homeEditor.resetToast'),
              });
            }}
          />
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
