import { Database, Eraser, Image as ImageIcon, LoaderCircle, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { api } from '@/api/client';
import type { CacheClearTarget, SystemStatus } from '@/api/types';
import { useI18n } from '@/i18n';
import { formatBytes } from '@/lib/format';

interface MaintenanceActionsCardProps {
  status?: SystemStatus;
  rescanning: boolean;
  isReapplying: boolean;
  isRegenThumbs: boolean;
  clearingCache: boolean;
  onRescan: () => void;
  onReapplyRules: () => void;
  onRegenThumbs: (force: boolean) => void;
  onClearCache: (target: CacheClearTarget) => void;
}

export function MaintenanceActionsCard({
  status,
  rescanning,
  isReapplying,
  isRegenThumbs,
  clearingCache,
  onRescan,
  onReapplyRules,
  onRegenThumbs,
  onClearCache,
}: MaintenanceActionsCardProps) {
  const { t, formatNumber } = useI18n();

  return (
    <div className="space-y-3 border-t border-[var(--border)] pt-4">
      <div className="text-xs font-bold text-[var(--fg-muted)]">{t('settings.maintenanceHeading')}</div>

      <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--bg)]/40">
        {/* Differential Scan */}
        <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{t('settings.rescanButton')}</div>
            <div className="text-xs text-[var(--fg-muted)]">{t('settings.rescanDesc')}</div>
          </div>
          <button
            type="button"
            disabled={rescanning}
            onClick={onRescan}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${rescanning ? 'animate-spin' : ''}`} />
            {rescanning ? t('settings.running') : t('settings.rescanButton')}
          </button>
        </div>

        {/* Reapply Path Rules */}
        <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{t('settings.reapplyRulesButton')}</div>
            <div className="text-xs text-[var(--fg-muted)]">{t('settings.reapplyRulesDesc')}</div>
          </div>
          <button
            type="button"
            disabled={isReapplying}
            onClick={onReapplyRules}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
          >
            {isReapplying ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {isReapplying ? t('settings.running') : t('settings.reapplyRulesButton')}
          </button>
        </div>

        {/* Generate Missing Thumbnails */}
        <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span>{t('settings.genMissingThumbs')}</span>
              {status && status.missing_covers_count > 0 && (
                <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--accent)]">
                  {formatNumber(status.missing_covers_count)}
                </span>
              )}
            </div>
            <div className="text-xs text-[var(--fg-muted)]">{t('settings.genMissingThumbsDesc')}</div>
          </div>
          <button
            type="button"
            disabled={isRegenThumbs}
            onClick={() => onRegenThumbs(false)}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
          >
            {isRegenThumbs ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5" />
            )}
            {isRegenThumbs ? t('settings.running') : t('settings.genMissingThumbs')}
          </button>
        </div>

        {/* Regenerate All Thumbnails */}
        <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{t('settings.regenAllThumbs')}</div>
            <div className="text-xs text-[var(--fg-muted)]">{t('settings.regenAllThumbsDesc')}</div>
          </div>
          <button
            type="button"
            disabled={isRegenThumbs}
            onClick={() => onRegenThumbs(true)}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-500 transition hover:bg-amber-500/20 disabled:opacity-50"
          >
            {isRegenThumbs ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5" />
            )}
            {isRegenThumbs ? t('settings.running') : t('settings.regenAllThumbs')}
          </button>
        </div>

        {/* Thumbnail Cache Cleanup */}
        <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{t('settings.cacheCleanHeading')}</div>
            <div className="text-xs text-[var(--fg-muted)]">{t('settings.cacheCleanDesc')}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
            <button
              type="button"
              disabled={clearingCache || (status !== undefined && status.page_cache_count === 0)}
              onClick={() => onClearCache('page_thumbs')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3.5 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
            >
              <Eraser className="h-3.5 w-3.5" />
              {t('settings.clearPageCacheButton')}
              {status && status.page_cache_bytes > 0 && (
                <span className="text-[11px] text-[var(--fg-muted)]">
                  ({formatBytes(status.page_cache_bytes)})
                </span>
              )}
            </button>
            <button
              type="button"
              disabled={clearingCache || (status !== undefined && status.orphan_thumbs_count === 0)}
              onClick={() => onClearCache('orphan_thumbs')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3.5 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('settings.pruneOrphansButton')}
              {status && status.orphan_thumbs_count > 0 && (
                <span className="text-[11px] text-[var(--fg-muted)]">
                  ({formatNumber(status.orphan_thumbs_count)})
                </span>
              )}
            </button>
          </div>
        </div>

        {/* SQLite Online Backup */}
        <div className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{t('settings.sqliteBackup')}</div>
            <div className="text-xs text-[var(--fg-muted)]">{t('settings.sqliteBackupDesc')}</div>
          </div>
          <a
            href={api.backupDownloadUrl()}
            download
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold transition hover:bg-[var(--surface-3)]"
          >
            <Database className="h-3.5 w-3.5" />
            {t('settings.sqliteBackup')}
            {status && status.db_bytes > 0 && (
              <span className="text-[11px] text-[var(--fg-muted)]">({formatBytes(status.db_bytes)})</span>
            )}
          </a>
        </div>
      </div>
    </div>
  );
}
