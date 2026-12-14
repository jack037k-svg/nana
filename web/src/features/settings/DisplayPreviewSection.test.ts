import { describe, expect, it } from 'vitest';
import type { Archive } from '@/api/types';
import {
  getDeviceKind,
  getTabForDeviceKind,
  pickPreviewArchives,
  resolveShelfWidthPx,
  tabBadge,
} from './DisplayPreviewSection';

describe('getDeviceKind', () => {
  it('mirrors the 640px / 1024px breakpoints used by VirtualArchiveGrid', () => {
    expect(getDeviceKind(375)).toBe('mobile');
    expect(getDeviceKind(639)).toBe('mobile');
    expect(getDeviceKind(640)).toBe('tablet');
    expect(getDeviceKind(1023)).toBe('tablet');
    expect(getDeviceKind(1024)).toBe('desktop');
    expect(getDeviceKind(1440)).toBe('desktop');
  });

  it('routes only mobile widths to the mobile tab', () => {
    expect(getTabForDeviceKind('mobile')).toBe('mobile');
    expect(getTabForDeviceKind('tablet')).toBe('desktop');
    expect(getTabForDeviceKind('desktop')).toBe('desktop');
  });
});

describe('tabBadge', () => {
  it('labels the tab matching the current device across all 5 locales at every width', () => {
    expect(tabBadge('mobile', 'mobile', 'ja')).toBe('現在のデバイス');
    expect(tabBadge('mobile', 'mobile', 'en')).toBe('Current Device');
    expect(tabBadge('mobile', 'mobile', 'zh-CN')).toBe('当前设备');
    expect(tabBadge('mobile', 'mobile', 'zh-TW')).toBe('目前裝置');
    expect(tabBadge('mobile', 'mobile', 'ko')).toBe('현재 기기');
    expect(tabBadge('mobile', 'desktop', 'ja')).toBeNull();
    expect(tabBadge('tablet', 'desktop', 'ja')).toBe('現在のデバイス');
    expect(tabBadge('tablet', 'desktop', 'en')).toBe('Current Device');
    expect(tabBadge('tablet', 'desktop', 'zh-CN')).toBe('当前设备');
    expect(tabBadge('tablet', 'desktop', 'zh-TW')).toBe('目前裝置');
    expect(tabBadge('tablet', 'desktop', 'ko')).toBe('현재 기기');
    expect(tabBadge('tablet', 'mobile', 'en')).toBeNull();
    expect(tabBadge('desktop', 'desktop', 'ja')).toBe('現在のデバイス');
    expect(tabBadge('desktop', 'desktop', 'en')).toBe('Current Device');
    expect(tabBadge('desktop', 'mobile', 'ja')).toBeNull();
  });
});

describe('pickPreviewArchives', () => {
  const arc = (over: Partial<Archive>): Archive => ({
    id: '',
    isTankoubon: false,
    title: '',
    filename: '',
    tagsRaw: '',
    tags: [],
    summary: '',
    isNew: false,
    extension: 'cbz',
    progress: 0,
    pageCount: 100,
    lastReadTime: 0,
    size: 0,
    toc: [],
    ...over,
  });

  it('prioritizes one tankoubon / reading / new / completed, then fills in order', () => {
    const archives = [
      arc({ id: 'a' }),
      arc({ id: 'b', isTankoubon: true }),
      arc({ id: 'c', progress: 10 }),
      arc({ id: 'd', isNew: true }),
      arc({ id: 'e', progress: 100 }),
      arc({ id: 'f' }),
    ];
    expect(pickPreviewArchives(archives).map((a) => a.id)).toEqual(['b', 'c', 'd', 'e', 'a', 'f']);
  });

  it('respects the limit and de-duplicates by id', () => {
    const archives = [arc({ id: 'a' }), arc({ id: 'a' }), arc({ id: 'b', isTankoubon: true }), arc({ id: 'c' })];
    expect(pickPreviewArchives(archives, 2).map((a) => a.id)).toEqual(['b', 'a']);
    expect(pickPreviewArchives([], 14)).toEqual([]);
  });
});

describe('resolveShelfWidthPx', () => {
  it('returns the mobile widths for the mobile tab', () => {
    expect(resolveShelfWidthPx('sm', 'mobile')).toBe(108);
    expect(resolveShelfWidthPx('md', 'mobile')).toBe(138);
    expect(resolveShelfWidthPx('lg', 'mobile')).toBe(172);
  });

  it('returns the desktop widths for the desktop tab', () => {
    expect(resolveShelfWidthPx('sm', 'desktop')).toBe(160);
    expect(resolveShelfWidthPx('md', 'desktop')).toBe(196);
    expect(resolveShelfWidthPx('lg', 'desktop')).toBe(232);
  });
});
