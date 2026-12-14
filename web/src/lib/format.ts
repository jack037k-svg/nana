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

export function formatTimestamp(unixSec: number, locale: Locale = getCurrentLocale()): string {
  if (!unixSec || unixSec <= 0) return translate(locale, 'common.unread');
  const d = new Date(unixSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${hh}:${mm}`;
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
