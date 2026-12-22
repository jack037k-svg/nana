import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { api } from '@/api/client';
import type { TagStat } from '@/api/types';
import { ModalSheet } from '@/components/ModalSheet';
import { useI18n, type MessageKey } from '@/i18n';
import {
  formatTagDraft,
  groupTagConversions,
  normalizeTagKey,
  parseTagConversionLines,
  type TagConversionError,
  type TagConversionGroup,
} from '@/lib/tags';
import { invalidateArchiveMutations } from '@/queries/keys';
import { useTagStats } from '@/queries/library';
import { useJobActions } from '@/stores/jobs';

const MERGE_SOURCES_PER_REQUEST = 100;

interface GroupResult {
  group: TagConversionGroup;
  ok: boolean;
  updatedArchives: number;
}

function conversionErrorKey(error: TagConversionError): MessageKey {
  switch (error) {
    case 'format':
      return 'tags.convertErrorFormat';
    case 'comma':
      return 'tags.convertErrorComma';
    case 'reserved':
      return 'tags.mergeReservedNamespace';
    case 'targetTooLong':
      return 'tags.convertErrorTooLong';
    case 'same':
      return 'tags.mergeSameTag';
    case 'duplicate':
      return 'tags.convertErrorDuplicate';
  }
}

export function TagConversionSection() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { notify } = useJobActions();
  const [text, setText] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<GroupResult[]>([]);

  const { data: stats, isError: statsError } = useTagStats(text.trim().length > 0 || confirmOpen, true);
  const statByKey = useMemo(() => {
    const map = new Map<string, TagStat>();
    for (const stat of stats ?? []) {
      map.set(normalizeTagKey(stat.namespace, stat.text), stat);
    }
    return map;
  }, [stats]);

  const rows = useMemo(() => parseTagConversionLines(text), [text]);
  const groups = useMemo(() => groupTagConversions(rows), [rows]);
  const errorRows = rows.filter((r) => r.error);
  const validCount = groups.reduce((n, g) => n + g.sources.length, 0);
  const statsReady = stats !== undefined && !statsError;
  const canExecute = !submitting && statsReady && validCount > 0 && errorRows.length === 0;

  const handleClose = () => {
    if (!submitting) setConfirmOpen(false);
  };

  const handleExecute = async () => {
    setSubmitting(true);
    const groupResults: GroupResult[] = [];
    let totalTags = 0;
    let totalArchives = 0;
    let failedGroups = 0;
    for (const group of groups) {
      let ok = true;
      let groupTags = 0;
      let groupArchives = 0;
      for (let i = 0; i < group.sources.length; i += MERGE_SOURCES_PER_REQUEST) {
        const chunk = group.sources.slice(i, i + MERGE_SOURCES_PER_REQUEST);
        try {
          const res = await api.mergeTags({
            sources: chunk.map(formatTagDraft),
            target: formatTagDraft(group.target),
          });
          groupTags += res.mergedTags;
          groupArchives += res.updatedArchives;
        } catch {
          ok = false;
          break;
        }
      }
      if (ok) {
        totalTags += groupTags;
        totalArchives += groupArchives;
      } else {
        failedGroups += 1;
      }
      groupResults.push({ group, ok, updatedArchives: groupArchives });
    }
    await invalidateArchiveMutations(queryClient);
    setSubmitting(false);
    setConfirmOpen(false);
    if (failedGroups === 0) {
      notify(
        t('tags.convertDone', { tags: totalTags, groups: groups.length, count: totalArchives }),
        'success'
      );
      setText('');
      setResults([]);
    } else {
      setResults(groupResults);
      notify(t('tags.convertPartial', { groups: failedGroups }), 'error');
    }
  };

  const badgeClass = (kind: 'ok' | 'new' | 'alias' | 'err') =>
    `shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
      kind === 'ok'
        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
        : kind === 'err'
          ? 'bg-rose-500/10 text-rose-500'
          : 'bg-[var(--surface-2)] text-[var(--fg-muted)]'
    }`;

  return (
    <section className="space-y-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="text-sm font-bold text-[var(--fg-muted)]">{t('tags.convertHeading')}</h2>
      <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
        {t('tags.convertDesc')}{' '}
        <span className="font-semibold text-rose-500">{t('tags.mergeWarning')}</span>
      </p>
      <p className="rounded-2xl border border-[var(--border)] bg-[var(--bg)]/40 px-3.5 py-2.5 font-mono text-[11px] leading-relaxed text-[var(--fg-muted)]">
        {t('tags.convertSyntax')}
      </p>

      <div>
        <label htmlFor="tag-conversion-input" className="sr-only">
          {t('tags.convertHeading')}
        </label>
        <textarea
          id="tag-conversion-input"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (results.length > 0) setResults([]);
          }}
          disabled={submitting}
          placeholder={t('tags.convertPlaceholder')}
          rows={6}
          spellCheck={false}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-base leading-relaxed outline-none focus:border-[var(--accent)] disabled:opacity-50 sm:text-sm"
        />
      </div>

      {statsError ? (
        <p className="text-xs font-semibold text-rose-500">{t('tags.convertStatsFailed')}</p>
      ) : rows.length > 0 ? (
        <div className="max-h-80 divide-y divide-[var(--border)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--bg)]/40">
          {rows.map((row) => {
            if (row.error || !row.source || !row.target) {
              return (
                <div key={row.line} className="flex items-start gap-2.5 px-3.5 py-3 text-[13px]">
                  <span className={badgeClass('err')}>✗ {row.line}</span>
                  <span className="min-w-0">
                    <code className="break-all font-mono">{row.raw}</code>
                    <span className="block text-xs leading-relaxed text-[var(--fg-muted)]">
                      {row.error
                        ? t(conversionErrorKey(row.error), {
                            line: row.duplicateOfLine ?? row.line,
                          })
                        : ''}
                    </span>
                  </span>
                </div>
              );
            }
            const sourceStat = statByKey.get(
              normalizeTagKey(row.source.namespace, row.source.text)
            );
            const targetStat = statByKey.get(
              normalizeTagKey(row.target.namespace, row.target.text)
            );
            const badgeKind = !targetStat ? 'new' : !sourceStat ? 'alias' : 'ok';
            const badgeLabel = !targetStat
              ? t('tags.convertStatusNew')
              : !sourceStat
                ? t('tags.convertStatusAliasOnly')
                : t('tags.convertStatusReady');
            const sourceInfo = sourceStat
              ? `${t('tags.mergeExistingTag', { count: sourceStat.count })}${sourceStat.hidden ? ` · ${t('tags.visibilityHidden')}` : ''}`
              : t('tags.convertSourceMissing');
            const targetInfo = targetStat
              ? `${t('tags.mergeExistingTag', { count: targetStat.count })}${targetStat.hidden ? ` · ${t('tags.visibilityHidden')}` : ''}`
              : t('tags.mergeNewTag');
            return (
              <div key={row.line} className="flex items-start gap-2.5 px-3.5 py-3 text-[13px]">
                <span className={badgeClass(badgeKind)}>{badgeLabel}</span>
                <span className="min-w-0">
                  <code className="break-all font-mono">
                    {formatTagDraft(row.source)} → {formatTagDraft(row.target)}
                  </code>
                  <span className="block text-xs leading-relaxed text-[var(--fg-muted)]">
                    {stats === undefined ? t('common.loading') : `${sourceInfo} / ${targetInfo}`}
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-semibold text-[var(--fg-muted)]">
              {t('tags.convertSummary', { conversions: validCount, groups: groups.length })}
            </span>
            {errorRows.length > 0 && (
              <span className="rounded-full bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-500">
                {t('tags.convertErrors', { count: errorRows.length })}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={!canExecute}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-500 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            {t('tags.convertExecute')}
          </button>
        </div>
      )}

      {results.length > 0 && (
        <div className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--bg)]/40">
          {results.map((result, i) => (
            <div key={i} className="flex items-start gap-2.5 px-3.5 py-3 text-[13px]">
              <span className={badgeClass(result.ok ? 'ok' : 'err')}>
                {result.ok
                  ? t('tags.convertGroupDone', {
                      target: formatTagDraft(result.group.target),
                      count: result.updatedArchives,
                    })
                  : t('tags.convertGroupFailed', {
                      target: formatTagDraft(result.group.target),
                    })}
              </span>
            </div>
          ))}
        </div>
      )}

      <ModalSheet
        open={confirmOpen}
        onClose={handleClose}
        title={<span>{t('tags.convertConfirmTitle')}</span>}
        footer={
          <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-4 pt-3 pb-safe-3">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleExecute()}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              {submitting && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
              {t('tags.mergeConfirm')}
            </button>
          </div>
        }
      >
        <div className="space-y-3 text-sm leading-relaxed">
          <p className="text-[var(--fg-muted)]">
            {t('tags.convertConfirmDesc', { conversions: validCount, groups: groups.length })}
          </p>
          <ul className="list-inside list-disc space-y-1.5">
            {groups.map((group) => (
              <li key={group.targetKey}>
                <code className="font-mono">
                  {group.sources.map(formatTagDraft).join(', ')} →{' '}
                  {formatTagDraft(group.target)}
                </code>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-rose-500">{t('tags.mergeWarning')}</p>
        </div>
      </ModalSheet>
    </section>
  );
}
