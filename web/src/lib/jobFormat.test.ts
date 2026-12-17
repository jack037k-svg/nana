import { beforeAll, describe, expect, it } from 'vitest';
import type { JobProgress } from '@/api/types';
import { loadAllLocales } from '@/i18n';
import {
  formatJobDuration,
  formatJobSummary,
  getJobLabelKey,
  getJobPhaseKey,
  getJobProgress,
} from './jobFormat';

beforeAll(() => loadAllLocales());

const progress = (partial: Partial<JobProgress>): JobProgress => ({
  processed: 0,
  total: 0,
  failed: 0,
  skipped: 0,
  missing: 0,
  errors: 0,
  updated: 0,
  ...partial,
});

describe('jobFormat helpers', () => {
  it('resolves task labels', () => {
    expect(getJobLabelKey('libraryScan')).toBe('job.libraryScan');
    expect(getJobLabelKey('reapplyPathRules')).toBe('job.reapplyRules');
    expect(getJobLabelKey('regenThumbs')).toBe('job.regenThumbs');
    expect(getJobLabelKey('regenThumbs', true)).toBe('job.regenAllThumbs');
    expect(getJobLabelKey('pageThumbs')).toBe('job.pageThumbs');
  });

  it('resolves known phases and returns null for unknown phases', () => {
    expect(getJobPhaseKey('walking')).toBe('job.phaseWalking');
    expect(getJobPhaseKey('scanning')).toBe('job.phaseScanning');
    expect(getJobPhaseKey('processing')).toBe('job.phaseProcessing');
    expect(getJobPhaseKey('finalizing')).toBe('job.phaseFinalizing');
    expect(getJobPhaseKey(undefined)).toBeNull();
  });

  it('calculates determinate and indeterminate progress accurately', () => {
    expect(getJobProgress({ task: 'libraryScan', progress: progress({}) })).toEqual({
      processed: 0,
      total: 0,
      percent: null,
      determinate: false,
    });
    expect(getJobProgress({ task: 'regenThumbs', progress: progress({ processed: 18, failed: 2, total: 40 }) })).toEqual({
      processed: 20,
      total: 40,
      percent: 50,
      determinate: true,
    });
    expect(getJobProgress({ task: 'libraryScan', progress: progress({ processed: 120, errors: 5, total: 100 }) })).toEqual({
      processed: 100,
      total: 100,
      percent: 100,
      determinate: true,
    });
  });

  it('formats job summaries across tasks and locales', () => {
    expect(
      formatJobSummary('libraryScan', progress({ processed: 3, skipped: 10, missing: 1, errors: 0 }), 'ja')
    ).toBe('処理 3 件 / スキップ 10 件 / 欠損 1 件');
    expect(formatJobSummary('libraryScan', progress({}), 'en')).toBe('No changes');
    expect(formatJobSummary('reapplyPathRules', progress({ updated: 42 }), 'en')).toBe('Updated 42 items');
    expect(formatJobSummary('regenThumbs', progress({ processed: 10, total: 12, failed: 2 }), 'ja')).toBe(
      '生成 10/12 / 失敗 2 件'
    );
    expect(formatJobSummary('regenThumbs', progress({}), 'ja')).toBe('変更なし');
  });

  it('formats durations cleanly', () => {
    expect(formatJobDuration(1000, 1000, 'ja')).toBe('1秒未満');
    expect(formatJobDuration(1000, 1014, 'ja')).toBe('14秒');
    expect(formatJobDuration(1000, 1135, 'en')).toBe('2m 15s');
  });
});
