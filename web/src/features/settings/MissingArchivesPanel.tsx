import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Trash2 } from 'lucide-react';
import type { MissingArchive } from '@/api/types';
import { useI18n } from '@/i18n';
import { formatTimestamp } from '@/lib/format';

interface MissingArchivesPanelProps {
  items: MissingArchive[];
  rescanning: boolean;
  purging: boolean;
  onRescan: () => void;
  onPurgeOne: (id: string, title: string) => void;
  onPurgeAll: () => void;
}

export function MissingArchivesPanel({
  items,
  rescanning,
  purging,
  onRescan,
  onPurgeOne,
  onPurgeAll,
}: MissingArchivesPanelProps) {
  const { locale, t, formatCount } = useI18n();
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  return (
    <div className="space-y-3 border-t border-[var(--border)] pt-4">
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-2 text-left text-xs font-bold text-amber-500"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{t('settings.missingHeading', { count: formatCount('item', items.length) })}</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={rescanning}
              onClick={onRescan}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-semibold transition hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${rescanning ? 'animate-spin' : ''}`} />
              {t('settings.rescanButton')}
            </button>
            <button
              type="button"
              disabled={purging}
              onClick={onPurgeAll}
              className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-3 py-1 text-[11px] font-semibold text-rose-500 transition hover:bg-rose-500/25 disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              {t('settings.missingPurgeAll')}
            </button>
          </div>
        </div>

        <p className="mt-1.5 text-xs text-[var(--fg-muted)]">{t('settings.missingDesc')}</p>

        {expanded && (
          <div className="mt-3 max-h-64 divide-y divide-[var(--border)] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg)]/70">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold">{item.title}</div>
                  <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">{item.relPath}</div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[var(--fg-muted)]">
                    <span>{t('settings.missingDetectedAt', { time: formatTimestamp(item.missingSince, locale) })}</span>
                    <span>{t('settings.missingAutoPurgeAt', { time: formatTimestamp(item.autoPurgeAt, locale) })}</span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={purging}
                  onClick={() => onPurgeOne(item.id, item.title)}
                  className="inline-flex shrink-0 items-center justify-center gap-1 rounded-full bg-rose-500/10 px-3 py-1.5 text-[11px] font-semibold text-rose-500 transition hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  {t('settings.missingPurgeOne')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
