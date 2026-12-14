import { Clock, Database, HardDrive, Image as ImageIcon, Sparkles } from 'lucide-react';
import type { SystemStatus } from '@/api/types';
import { useI18n } from '@/i18n';
import { formatBytes } from '@/lib/format';

function formatIntervalLabel(sec: number, formatCount: (unit: 'second', n: number) => string): string {
  if (sec < 60) return formatCount('second', sec);
  const mins = Math.round(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.round((mins / 60) * 10) / 10;
  return `${hours}h`;
}

export function StorageOverviewCard({
  status,
  missingCount,
}: {
  status?: SystemStatus;
  missingCount: number;
}) {
  const { t, formatNumber, formatCount } = useI18n();
  const pageCachePercent =
    status && status.page_cache_limit_bytes > 0
      ? Math.min(100, Math.round((status.page_cache_bytes / status.page_cache_limit_bytes) * 100))
      : 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3">
          <div className="text-[11px] font-medium text-[var(--fg-muted)]">{t('settings.statArchives')}</div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            {status ? formatNumber(status.total_archives) : '—'}
          </div>
          <div
            className={`mt-0.5 text-[11px] ${
              missingCount > 0 ? 'font-semibold text-amber-500' : 'text-[var(--fg-muted)]'
            }`}
          >
            {t('settings.statMissing')}: {formatNumber(missingCount)}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3">
          <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--fg-muted)]">
            <Database className="h-3 w-3" />
            {t('settings.statDbSize')}
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            {status ? formatBytes(status.db_bytes) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">SQLite WAL</div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3">
          <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--fg-muted)]">
            <ImageIcon className="h-3 w-3" />
            {t('settings.statCovers')}
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            {status ? formatBytes(status.covers_bytes) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
            {status
              ? status.missing_covers_count > 0
                ? t('settings.statCoversMissing', { count: formatNumber(status.missing_covers_count) })
                : t('settings.statCoversComplete')
              : '—'}
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/60 p-3">
          <div className="flex items-center gap-1 text-[11px] font-medium text-[var(--fg-muted)]">
            <HardDrive className="h-3 w-3" />
            {t('settings.statPageCache')}
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            {status ? formatBytes(status.page_cache_bytes) : '—'}
          </div>
          {status && status.page_cache_limit_bytes > 0 ? (
            <div className="mt-1 space-y-1">
              <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)]"
                  style={{ width: `${pageCachePercent}%` }}
                />
              </div>
              <div className="text-[10px] tabular-nums text-[var(--fg-muted)]">
                {t('settings.statPageCacheLimit', { limit: formatBytes(status.page_cache_limit_bytes) })}
              </div>
            </div>
          ) : (
            <div className="mt-0.5 text-[11px] text-[var(--fg-muted)]">—</div>
          )}
        </div>
      </div>

      {status && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${
              status.watch_fs
                ? 'bg-emerald-500/10 text-emerald-500'
                : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                status.watch_fs ? 'bg-emerald-500' : 'bg-[var(--fg-muted)]'
              }`}
            />
            {status.watch_fs ? t('settings.statWatchOn') : t('settings.statWatchOff')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-medium text-[var(--fg-muted)]">
            <Clock className="h-3 w-3" />
            {status.scan_interval_sec > 0
              ? t('settings.statScanInterval', {
                  interval: formatIntervalLabel(status.scan_interval_sec, formatCount),
                })
              : t('settings.statScanIntervalOff')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-medium text-[var(--fg-muted)]">
            <Sparkles className="h-3 w-3" />
            {t('settings.statRulesCount', { count: formatNumber(status.rules_count) })}
          </span>
        </div>
      )}
    </div>
  );
}
