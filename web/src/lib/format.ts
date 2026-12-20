import type { Archive } from '@/api/types';
import { translate, type Locale } from '@/i18n';
import { getCurrentLocale } from '@/stores/settings';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatDateTime(date: Date, includeTime = true): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  if (!includeTime) return `${y}/${m}/${day}`;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${hh}:${mm}`;
}

export function formatTimestamp(unixSec: number, locale: Locale = getCurrentLocale()): string {
  if (!unixSec || unixSec <= 0) return translate(locale, 'common.unread');
  return formatDateTime(new Date(unixSec * 1000), true);
}

export function getProgressPercent(archive: Pick<Archive, 'progress' | 'pageCount'>): number {
  if (!archive.pageCount || archive.pageCount <= 0) return 0;
  const clamped = Math.min(Math.max(archive.progress, 0), archive.pageCount);
  return Math.round((clamped / archive.pageCount) * 100);
}

export function getReadStatus(
  archive: Pick<Archive, 'isNew' | 'progress' | 'pageCount'>
): 'new' | 'reading' | 'completed' | 'unread' {
  if (archive.pageCount > 0 && archive.progress >= archive.pageCount) return 'completed';
  if (archive.progress > 0) return 'reading';
  if (archive.isNew) return 'new';
  return 'unread';
}

/** Splits a content-root-relative archive path into directory path and basename. */
export function splitArchivePath(filename: string): { dirPath: string; basename: string } {
  const normalized = filename.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return { dirPath: '', basename: '' };
  const slashIdx = normalized.lastIndexOf('/');
  if (slashIdx === -1) return { dirPath: '', basename: normalized };
  return {
    dirPath: normalized.slice(0, slashIdx),
    basename: normalized.slice(slashIdx + 1),
  };
}
