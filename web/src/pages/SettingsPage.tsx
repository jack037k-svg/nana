import { useMemo, useState } from 'react';
import { Database, Download, Image as ImageIcon, RefreshCw, RotateCcw, Sparkles, Upload } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { AppShell } from '@/components/AppShell';
import { ToggleRow } from '@/components/ToggleRow';
import { ReaderSettingsPanel } from '@/features/reader/ReaderSettingsPanel';
import { MAX_PREVIEW_PAGES } from '@/features/reader/ReaderSettingsPreviews';
import { DisplayPreviewSection } from '@/features/settings/DisplayPreviewSection';
import { useI18n } from '@/i18n';
import { queryKeys } from '@/queries/keys';
import { useRescanLibrary } from '@/queries/library';
import { useJobs } from '@/stores/jobs';
import {
  DEFAULT_SIDEBAR_NAV_ITEMS,
  exportSettingsJSON,
  importSettingsJSON,
  resetSettings,
  updateSettings,
  useSettings,
  type LanguageSetting,
  type ThemeMode,
} from '@/stores/settings';

export function SettingsPage() {
  const settings = useSettings();
  const { t, translateError } = useI18n();
  const { notify, trackJob } = useJobs();
  const queryClient = useQueryClient();
  const { rescan, rescanning } = useRescanLibrary();
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  const { data: previewSearch } = useQuery({
    queryKey: queryKeys.displayPreviewArchives(settings.groupByTanks),
    queryFn: () =>
      api.search({ start: 0, sortby: 'title', order: 'asc', groupby_tanks: settings.groupByTanks }),
    staleTime: 5 * 60_000,
  });
  const sampleArchiveId = useMemo(
    () => previewSearch?.data.find((archive) => !archive.isTankoubon)?.id ?? '',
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

  const handleExport = () => {
    const blob = new Blob([exportSettingsJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nana-settings.json';
    a.click();
    URL.revokeObjectURL(url);
    notify(t('settings.exported'), 'success');
  };

  const handleImport = () => {
    if (importSettingsJSON(importText)) {
      setShowImport(false);
      setImportText('');
      notify(t('settings.imported'), 'success');
    } else {
      notify(t('settings.invalidJson'), 'error');
    }
  };

  const handleReapplyRules = async () => {
    try {
      const res = await api.reapplyPathRules();
      if (res.job) {
        trackJob(res.job, 'job.reapplyRules', () => queryClient.invalidateQueries());
        notify(t('settings.reapplyRulesStarted'), 'info');
      } else {
        await queryClient.invalidateQueries();
        notify(t('settings.reapplyRulesDone'), 'success');
      }
    } catch (e) {
      notify(translateError(e, 'common.failed'), 'error');
    }
  };

  const handleRegenThumbs = async (force: boolean) => {
    try {
      const res = await api.regenThumbs(force);
      if (res.job) {
        trackJob(res.job, 'job.regenThumbs', () => queryClient.invalidateQueries());
      } else {
        notify(t('settings.regenThumbsRequested'), 'success');
      }
    } catch (e) {
      notify(translateError(e, 'common.failed'), 'error');
    }
  };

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

        {/* Library Management */}
        <section className="space-y-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.libraryMgmtHeading')}</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={rescanning}
              onClick={() => void rescan('settings.rescanStarted')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-3)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? 'animate-spin' : ''}`} /> {t('settings.rescanButton')}
            </button>
            <button
              type="button"
              onClick={() => void handleReapplyRules()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-3)]"
            >
              <Sparkles className="h-3.5 w-3.5" /> {t('settings.reapplyRulesButton')}
            </button>
            <button
              type="button"
              onClick={() => void handleRegenThumbs(false)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-3)]"
            >
              <ImageIcon className="h-3.5 w-3.5" /> {t('settings.genMissingThumbs')}
            </button>
            <button
              type="button"
              onClick={() => void handleRegenThumbs(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-3)]"
            >
              <ImageIcon className="h-3.5 w-3.5" /> {t('settings.regenAllThumbs')}
            </button>
            <a
              href={api.backupDownloadUrl()}
              download
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-3)]"
            >
              <Database className="h-3.5 w-3.5" /> {t('settings.sqliteBackup')}
            </a>
          </div>
        </section>

        {/* Backup / Restore local settings */}
        <section className="space-y-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('settings.deviceBackupHeading')}</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" /> {t('settings.exportJson')}
            </button>
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold"
            >
              <Upload className="h-3.5 w-3.5" /> {t('settings.importJson')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(t('settings.resetConfirm'))) {
                  resetSettings();
                  notify(t('settings.resetDone'));
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-500"
            >
              <RotateCcw className="h-3.5 w-3.5" /> {t('common.reset')}
            </button>
          </div>

          {showImport && (
            <div className="space-y-2 pt-2">
              <textarea
                rows={4}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={t('settings.importPlaceholder')}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-base sm:text-xs"
              />
              <button
                type="button"
                onClick={handleImport}
                className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-xs font-bold text-white"
              >
                {t('settings.applyImport')}
              </button>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
