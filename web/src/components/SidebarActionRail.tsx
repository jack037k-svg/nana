import { useNavigate } from 'react-router';
import { Monitor, Moon, RefreshCw, Settings, Sun, Upload } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useRescanLibrary } from '@/queries/library';
import { useJobActions } from '@/stores/jobs';
import { useOverlayActions } from '@/stores/overlays';
import { updateSettings, useSettings } from '@/stores/settings';

interface SidebarActionRailProps {
  onCloseDrawer: () => void;
}

export function SidebarActionRail({ onCloseDrawer }: SidebarActionRailProps) {
  const navigate = useNavigate();
  const settings = useSettings();
  const { t } = useI18n();
  const { notify } = useJobActions();
  const { openUpload } = useOverlayActions();
  const { rescan, rescanning } = useRescanLibrary();

  const labelForTheme = (mode: typeof settings.theme) =>
    t(mode === 'dark' ? 'theme.dark' : mode === 'light' ? 'theme.light' : 'theme.system');

  const cycleTheme = () => {
    const next = settings.theme === 'light' ? 'dark' : settings.theme === 'dark' ? 'system' : 'light';
    updateSettings({ theme: next });
    notify(t('nav.themeChanged', { theme: labelForTheme(next) }));
  };

  const themeLabel = labelForTheme(settings.theme);

  return (
    <div className="flex w-16 shrink-0 flex-col items-center justify-between border-r border-[var(--border)] px-2 pt-safe-4 pb-safe-4">
      <div className="flex flex-col items-center gap-2.5">
        <button
          type="button"
          onClick={() => void rescan()}
          disabled={rescanning}
          title={t('nav.rescanLibrary')}
          aria-label={t('nav.rescanLibrary')}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--fg)] shadow-xs transition hover:bg-[var(--surface-2)] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${rescanning ? 'animate-spin' : ''}`} />
        </button>
        <button
          type="button"
          onClick={() => {
            onCloseDrawer();
            openUpload();
          }}
          title={t('nav.uploadArchive')}
          aria-label={t('nav.uploadArchive')}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--fg)] shadow-xs transition hover:bg-[var(--surface-2)]"
        >
          <Upload className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-col items-center gap-2.5">
        <button
          type="button"
          onClick={cycleTheme}
          title={t('nav.themeSwitch', { theme: themeLabel })}
          aria-label={t('nav.themeSwitch', { theme: themeLabel })}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--fg)] shadow-xs transition hover:bg-[var(--surface-2)]"
        >
          {settings.theme === 'dark' ? (
            <Moon className="h-4 w-4" />
          ) : settings.theme === 'light' ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Monitor className="h-4 w-4" />
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            onCloseDrawer();
            navigate('/settings');
          }}
          title={t('nav.settings')}
          aria-label={t('nav.settings')}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--fg)] shadow-xs transition hover:bg-[var(--surface-2)]"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
