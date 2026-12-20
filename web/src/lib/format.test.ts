import { beforeAll, describe, expect, it } from 'vitest';
import { loadAllLocales } from '@/i18n';
import {
  formatBytes,
  formatTimestamp,
  getProgressPercent,
  getReadStatus,
  splitArchivePath,
} from './format';

beforeAll(() => loadAllLocales());

describe('format helpers', () => {
  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB');
  });

  it('formats timestamps and handles unread values across all 5 locales', () => {
    expect(formatTimestamp(0, 'ja')).toBe('未閲覧');
    expect(formatTimestamp(0, 'en')).toBe('Unread');
    expect(formatTimestamp(0, 'zh-CN')).toBe('未读');
    expect(formatTimestamp(0, 'zh-TW')).toBe('未讀');
    expect(formatTimestamp(0, 'ko')).toBe('미열람');
    const sec = new Date(2025, 2, 4, 8, 9).getTime() / 1000;
    expect(formatTimestamp(sec)).toBe('2025/03/04 08:09');
  });

  it('computes progress percent and read status', () => {
    expect(getProgressPercent({ progress: 5, pageCount: 20 })).toBe(25);
    expect(getProgressPercent({ progress: 25, pageCount: 20 })).toBe(100);
    expect(getProgressPercent({ progress: 5, pageCount: 0 })).toBe(0);

    expect(getReadStatus({ isNew: true, progress: 0, pageCount: 20 })).toBe('new');
    expect(getReadStatus({ isNew: false, progress: 0, pageCount: 20 })).toBe('unread');
    expect(getReadStatus({ isNew: true, progress: 3, pageCount: 20 })).toBe('reading');
    expect(getReadStatus({ isNew: false, progress: 20, pageCount: 20 })).toBe('completed');
  });

  it('splits archive paths across unix, windows, root-level, and empty inputs', () => {
    expect(splitArchivePath('comics/author-a/volume-01.cbz')).toEqual({
      dirPath: 'comics/author-a',
      basename: 'volume-01.cbz',
    });
    expect(splitArchivePath('comics\\sub\\volume-02.zip')).toEqual({
      dirPath: 'comics/sub',
      basename: 'volume-02.zip',
    });
    expect(splitArchivePath('/root-book.cbz')).toEqual({
      dirPath: '',
      basename: 'root-book.cbz',
    });
    expect(splitArchivePath('single.cbz')).toEqual({
      dirPath: '',
      basename: 'single.cbz',
    });
    expect(splitArchivePath('   ')).toEqual({
      dirPath: '',
      basename: '',
    });
  });
});
