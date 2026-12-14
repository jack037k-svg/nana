import type { JobNotes, JobStatus } from '@/api/types';
import { formatCount, formatNumber, translate, type Locale, type MessageKey } from '@/i18n';
import { getCurrentLocale } from '@/stores/settings';

export interface JobProgressInfo {
  processed: number;
  total: number;
  percent: number | null;
  determinate: boolean;
}

function asNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

export function getJobLabelKey(task: string, notes?: JobNotes | null): MessageKey {
  switch (task) {
    case 'library_scan':
      return 'job.libraryScan';
    case 'reapply_path_rules':
      return 'job.reapplyRules';
    case 'regen_thumbs':
      return notes?.force ? 'job.regenAllThumbs' : 'job.regenThumbs';
    case 'page_thumbs':
      return 'job.pageThumbs';
    default:
      return 'job.libraryScan';
  }
}

export function getJobPhaseKey(phase?: string): MessageKey | null {
  switch (phase) {
    case 'walking':
      return 'job.phaseWalking';
    case 'scanning':
      return 'job.phaseScanning';
    case 'processing':
      return 'job.phaseProcessing';
    case 'finalizing':
      return 'job.phaseFinalizing';
    default:
      return null;
  }
}

export function getJobProgress(job: Pick<JobStatus, 'task' | 'notes'>): JobProgressInfo {
  const notes = job.notes;
  if (!notes) {
    return { processed: 0, total: 0, percent: null, determinate: false };
  }
  const total = asNonNegativeInt(notes.total);
  const failed = asNonNegativeInt(notes.failed);
  const errors = asNonNegativeInt(notes.errors);
  const rawProcessed = asNonNegativeInt(notes.processed);
  const progressed = job.task === 'regen_thumbs' ? rawProcessed + failed : rawProcessed + errors;

  if (total <= 0) {
    return { processed: rawProcessed, total: 0, percent: null, determinate: false };
  }
  const clamped = Math.min(progressed, total);
  const percent = Math.min(100, Math.round((clamped / total) * 100));
  return {
    processed: clamped,
    total,
    percent,
    determinate: true,
  };
}

export function formatJobSummary(
  task: string,
  notes?: JobNotes | null,
  locale: Locale = getCurrentLocale()
): string {
  if (!notes) return '';
  const parts: string[] = [];

  if (task === 'library_scan') {
    const processed = asNonNegativeInt(notes.processed);
    const skipped = asNonNegativeInt(notes.skipped);
    const missing = asNonNegativeInt(notes.missing);
    const errors = asNonNegativeInt(notes.errors);
    if (processed > 0) {
      parts.push(translate(locale, 'job.summaryProcessed', { count: formatCount('item', processed, locale) }));
    }
    if (skipped > 0) {
      parts.push(translate(locale, 'job.summarySkipped', { count: formatCount('item', skipped, locale) }));
    }
    if (missing > 0) {
      parts.push(translate(locale, 'job.summaryMissing', { count: formatCount('item', missing, locale) }));
    }
    if (errors > 0) {
      parts.push(translate(locale, 'job.summaryErrors', { count: formatCount('item', errors, locale) }));
    }
    if (parts.length === 0) {
      return translate(locale, 'job.summaryNoChanges');
    }
    return parts.join(' / ');
  }

  if (task === 'reapply_path_rules') {
    const updated = asNonNegativeInt(notes.updated ?? notes.processed);
    return translate(locale, 'job.summaryUpdated', { count: formatCount('item', updated, locale) });
  }

  if (task === 'regen_thumbs') {
    const processed = asNonNegativeInt(notes.processed);
    const total = asNonNegativeInt(notes.total);
    const failed = asNonNegativeInt(notes.failed);
    if (total === 0 && processed === 0 && failed === 0) {
      return translate(locale, 'job.summaryNoChanges');
    }
    parts.push(
      translate(locale, 'job.summaryGenerated', {
        done: formatNumber(processed, locale),
        total: formatNumber(total || processed, locale),
      })
    );
    if (failed > 0) {
      parts.push(translate(locale, 'job.summaryFailed', { count: formatCount('item', failed, locale) }));
    }
    return parts.join(' / ');
  }

  return '';
}

export function formatJobDuration(
  createdAt: number,
  updatedAt: number,
  locale: Locale = getCurrentLocale()
): string {
  if (!createdAt || !updatedAt || updatedAt < createdAt) {
    return translate(locale, 'job.durationUnderSec');
  }
  const diff = updatedAt - createdAt;
  if (diff < 1) {
    return translate(locale, 'job.durationUnderSec');
  }
  if (diff < 60) {
    return translate(locale, 'job.durationSec', { sec: diff });
  }
  const min = Math.floor(diff / 60);
  const sec = diff % 60;
  return translate(locale, 'job.durationMinSec', { min, sec });
}
