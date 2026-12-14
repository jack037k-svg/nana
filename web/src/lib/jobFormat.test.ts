import { beforeAll, describe, expect, it } from 'vitest';
import { loadAllLocales } from '@/i18n';
import {
  formatJobDuration,
  formatJobSummary,
  getJobLabelKey,
  getJobPhaseKey,
  getJobProgress,
} from './jobFormat';

beforeAll(() => loadAllLocales());

describe('jobFormat helpers', () => {
  it('resolves task labels including force thumbnail regeneration', () => {
    expect(getJobLabelKey('library_scan')).toBe('job.libraryScan');
    expect(getJobLabelKey('reapply_path_rules')).toBe('job.reapplyRules');
    expect(getJobLabelKey('regen_thumbs', { force: false })).toBe('job.regenThumbs');
    expect(getJobLabelKey('regen_thumbs', { force: true })).toBe('job.regenAllThumbs');
    expect(getJobLabelKey('page_thumbs')).toBe('job.pageThumbs');
  });

  it('resolves known phases and returns null for unknown phases', () => {
    expect(getJobPhaseKey('walking')).toBe('job.phaseWalking');
    expect(getJobPhaseKey('scanning')).toBe('job.phaseScanning');
    expect(getJobPhaseKey('processing')).toBe('job.phaseProcessing');
    expect(getJobPhaseKey('finalizing')).toBe('job.phaseFinalizing');
    expect(getJobPhaseKey(undefined)).toBeNull();
  });

  it('calculates determinate and indeterminate progress accurately', () => {
    expect(getJobProgress({ task: 'library_scan', notes: { phase: 'walking' } })).toEqual({
      processed: 0,
      total: 0,
      percent: null,
      determinate: false,
    });
    expect(getJobProgress({ task: 'regen_thumbs', notes: { processed: 18, failed: 2, total: 40 } })).toEqual({
      processed: 20,
      total: 40,
      percent: 50,
      determinate: true,
    });
    expect(getJobProgress({ task: 'library_scan', notes: { processed: 120, errors: 5, total: 100 } })).toEqual({
      processed: 100,
      total: 100,
      percent: 100,
      determinate: true,
    });
  });

  it('formats job summaries across tasks and locales', () => {
    expect(
      formatJobSummary('library_scan', { processed: 3, skipped: 10, missing: 1, errors: 0 }, 'ja')
    ).toBe('処理 3 件 / スキップ 10 件 / 欠損 1 件');
    expect(
      formatJobSummary('library_scan', { processed: 0, skipped: 0, missing: 0, errors: 0 }, 'en')
    ).toBe('No changes');
    expect(formatJobSummary('reapply_path_rules', { updated: 42 }, 'en')).toBe('Updated 42 items');
    expect(formatJobSummary('regen_thumbs', { processed: 10, total: 12, failed: 2 }, 'ja')).toBe(
      '生成 10/12 / 失敗 2 件'
    );
    expect(formatJobSummary('regen_thumbs', { processed: 0, total: 0, failed: 0 }, 'ja')).toBe('変更なし');
  });

  it('formats durations cleanly', () => {
    expect(formatJobDuration(1000, 1000, 'ja')).toBe('1秒未満');
    expect(formatJobDuration(1000, 1014, 'ja')).toBe('14秒');
    expect(formatJobDuration(1000, 1135, 'en')).toBe('2m 15s');
  });
});
