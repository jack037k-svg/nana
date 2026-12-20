import { useMemo, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { TagStat } from '@/api/types';
import { ModalSheet } from '@/components/ModalSheet';
import { SegmentedControl } from '@/components/SegmentedControl';
import { useI18n } from '@/i18n';
import { namespaceLabel } from '@/lib/tags';

export function TagBulkVisibilitySheet({
  open,
  onClose,
  mode,
  tagVisibility,
  modeStats,
  availableNamespaces,
  submitting,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'tags' | 'artists';
  tagVisibility: 'visible' | 'hidden';
  modeStats: readonly TagStat[];
  availableNamespaces: readonly string[];
  submitting: boolean;
  onApply: (candidates: TagStat[]) => void | Promise<void>;
}) {
  const { locale, t, formatCount } = useI18n();
  const [scope, setScope] = useState<string>('all');
  const [comparator, setComparator] = useState<'lt' | 'gte'>('lt');
  const [thresholdText, setThresholdText] = useState<string>('3');

  const isHiding = tagVisibility === 'visible';
  const selectableNamespaces = useMemo(
    () => availableNamespaces.filter((ns) => ns !== 'date_added'),
    [availableNamespaces]
  );
  const effectiveScope =
    mode === 'artists' || scope === 'all' || selectableNamespaces.includes(scope) ? scope : 'all';

  const parsedThreshold = Number.parseInt(thresholdText, 10);
  const validThreshold = Number.isFinite(parsedThreshold) && parsedThreshold >= 1;

  const candidates = useMemo(() => {
    if (!validThreshold) return [] as TagStat[];
    return modeStats.filter((stat) => {
      if (stat.namespace === 'date_added') return false;
      if (mode === 'tags' && effectiveScope !== 'all') {
        const ns = stat.namespace && stat.namespace.trim() !== '' ? stat.namespace.trim() : 'other';
        if (ns !== effectiveScope) return false;
      }
      return comparator === 'lt' ? stat.count < parsedThreshold : stat.count >= parsedThreshold;
    });
  }, [validThreshold, modeStats, mode, effectiveScope, comparator, parsedThreshold]);

  const sampleText = useMemo(
    () =>
      candidates
        .slice(0, 3)
        .map((c) => c.text)
        .join(' / '),
    [candidates]
  );

  const countLabel = formatCount('item', candidates.length);
  const canSubmit = !submitting && validThreshold && candidates.length > 0;

  return (
    <ModalSheet
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      maxWidthClass="max-w-md"
      title={<span>{isHiding ? t('tags.bulkHideTitle') : t('tags.bulkShowTitle')}</span>}
      footer={
        <div className="flex items-center gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 pt-3 pb-safe-3">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="flex-1 whitespace-nowrap rounded-full bg-[var(--surface-2)] py-2.5 text-xs font-semibold text-[var(--fg)] transition hover:bg-[var(--surface-3)] disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void onApply(candidates)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] py-2.5 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-45"
          >
            {submitting && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            <span>
              {isHiding
                ? t('tags.bulkHideConfirm', { count: countLabel })
                : t('tags.bulkShowConfirm', { count: countLabel })}
            </span>
          </button>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {mode === 'tags' && selectableNamespaces.length > 0 && (
          <div>
            <div className="mb-2 font-semibold text-[var(--fg-muted)]">{t('tags.bulkScopeLabel')}</div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  effectiveScope === 'all'
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--surface-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {t('tags.bulkScopeAll')}
              </button>
              {selectableNamespaces.map((ns) => (
                <button
                  key={ns}
                  type="button"
                  onClick={() => setScope(ns)}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    effectiveScope === ns
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--surface-2)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  {namespaceLabel(ns, locale)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="mb-2 font-semibold text-[var(--fg-muted)]">{t('tags.bulkCountCondition')}</div>
          <div className="flex items-center gap-2">
            <SegmentedControl
              size="xs"
              ariaLabel={t('tags.bulkCountCondition')}
              value={comparator}
              onChange={(v) => setComparator(v === 'gte' ? 'gte' : 'lt')}
              options={[
                { value: 'lt', label: t('tags.bulkOpLt') },
                { value: 'gte', label: t('tags.bulkOpGte') },
              ]}
            />
            <input
              type="number"
              min={1}
              max={9999}
              value={thresholdText}
              onChange={(e) => setThresholdText(e.target.value)}
              aria-label={t('tags.bulkCountCondition')}
              className="w-20 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-center text-sm font-bold tabular-nums text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none"
            />
            <span className="text-[var(--fg-muted)]">{t('tags.bulkUnitBooks')}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--fg-muted)]">{t('tags.bulkPreviewCount')}</span>
            <span
              className={`text-sm font-bold tabular-nums ${
                candidates.length > 0 ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
              }`}
            >
              {countLabel}
            </span>
          </div>
          <p className="mt-1 truncate text-[11px] text-[var(--fg-muted)]">
            {candidates.length > 0
              ? t('tags.bulkPreviewSample', { sample: sampleText })
              : t('tags.bulkPreviewEmpty')}
          </p>
        </div>
      </div>
    </ModalSheet>
  );
}
