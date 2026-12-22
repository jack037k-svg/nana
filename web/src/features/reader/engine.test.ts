import { describe, expect, it } from 'vitest';
import type { Archive } from '@/api/types';
import { DEFAULT_SETTINGS } from '@/stores/settings';
import { computeFrequentTags } from '@/stores/frequentTags';
import { clearReadingQueue, resolveAdjacentArchive, setReadingQueue } from '@/stores/readingQueue';
import {
  buildSpreads,
  computeCenteredScrollTop,
  computeShortArchiveAutoScrollThreshold,
  computeVerticalContainBox,
  computeVerticalEdgeSpacer,
  computeVerticalPageHeight,
  findCenterPageIndex,
  findSpreadIndexForPage,
  getPreloadWindow,
  getThumbWindow,
  isVerticalGaplessMode,
  isVerticalMode,
  resolveVerticalStepAction,
  shouldShiftThumbWindow,
  thumbCenterPage,
  type VerticalSpan,
} from './engine';

function mockArchive(id: string, extra?: Partial<Archive>): Archive {
  return {
    id,
    title: id,
    filename: `${id}.cbz`,
    tagsRaw: '',
    tags: [],
    summary: '',
    isNew: false,
    isFavorite: false,
    favoritedAt: 0,
    extension: 'cbz',
    progress: 0,
    pageCount: 10,
    lastReadTime: 0,
    size: 1000,
    toc: [],
    ...extra,
  };
}

describe('reader engine', () => {
  it('builds single-page spreads for single and vertical modes', () => {
    const spreads = buildSpreads(4, {
      mode: 'single-rtl',
      spreadCoverOffset: true,
      autoSingleWidePage: true,
      dimensions: {},
    });
    expect(spreads).toEqual([[1], [2], [3], [4]]);
  });

  it('builds 2-page spreads with cover offset', () => {
    const spreads = buildSpreads(5, {
      mode: 'spread-rtl',
      spreadCoverOffset: true,
      autoSingleWidePage: true,
      dimensions: {},
    });
    expect(spreads).toEqual([[1], [2, 3], [4, 5]]);
    expect(findSpreadIndexForPage(spreads, 3)).toBe(1);
  });

  it('isolates wide landscape pages automatically in spread mode', () => {
    const spreads = buildSpreads(6, {
      mode: 'spread-rtl',
      spreadCoverOffset: true,
      autoSingleWidePage: true,
      dimensions: {
        3: { width: 2400, height: 1600 },
      },
    });
    expect(spreads).toEqual([[1], [2], [3], [4, 5], [6]]);
  });

  it('computes bounded preload window prioritizing ahead pages', () => {
    expect(getPreloadWindow(3, 10, 2, 4)).toEqual([3, 4, 5, 6, 7, 2, 1]);
    expect(getPreloadWindow(1, 3, 2, 4)).toEqual([1, 2, 3]);
  });

  it('computes the thumbnail window clamped to archive bounds', () => {
    expect(getThumbWindow(37, 124)).toEqual({ start: 25, end: 49 });
    expect(getThumbWindow(1, 124)).toEqual({ start: 1, end: 13 });
    expect(getThumbWindow(124, 124)).toEqual({ start: 112, end: 124 });
    expect(getThumbWindow(3, 10)).toEqual({ start: 1, end: 10 });
    expect(getThumbWindow(5, 0)).toEqual({ start: 1, end: 0 });
  });

  it('shifts the thumbnail window only near its edges', () => {
    const win = { start: 25, end: 49 };
    expect(shouldShiftThumbWindow(37, win)).toBe(false);
    expect(shouldShiftThumbWindow(28, win)).toBe(true);
    expect(shouldShiftThumbWindow(46, win)).toBe(true);
    expect(shouldShiftThumbWindow(29, win)).toBe(false);
    expect(shouldShiftThumbWindow(45, win)).toBe(false);
  });

  it('maps strip scroll position to the center page', () => {
    // Page 37 centered in a 400px viewport with 75px pitch and 14px leading pad:
    // scrollLeft = 14 + 36*75 - 200 + 75/2 = 2551.5 -> use the exact centering target below.
    const scrollLeft = 14 + 36 * 75 - 200 + 37;
    expect(thumbCenterPage(scrollLeft, 400, 75, 124)).toBe(37);
    expect(thumbCenterPage(0, 400, 75, 124)).toBe(3);
    expect(thumbCenterPage(999999, 400, 75, 124)).toBe(124);
    expect(thumbCenterPage(0, 400, 0, 124)).toBe(1);
  });

  it('identifies vertical and vertical-gapless reading modes', () => {
    expect(isVerticalMode('vertical')).toBe(true);
    expect(isVerticalMode('vertical-gapless')).toBe(true);
    expect(isVerticalMode('single-ltr')).toBe(false);
    expect(isVerticalGaplessMode('vertical')).toBe(false);
    expect(isVerticalGaplessMode('vertical-gapless')).toBe(true);
  });

  it('computes vertical page heights accurately across mixed aspect ratios, devices, and fit modes', () => {
    // Smartphone portrait (390x844): 16:9 landscape & 2:3 portrait fit within viewport in contain mode
    expect(computeVerticalPageHeight({ width: 1600, height: 900 }, 390, 844, 'contain', 500)).toBeCloseTo(219.375);
    expect(computeVerticalPageHeight({ width: 1000, height: 1500 }, 390, 844, 'contain', 500)).toBeCloseTo(585);
    // iPad Mini portrait (column 736, viewport 1024): tall portrait clamps to 1024px in contain (no cutoff)
    expect(computeVerticalPageHeight({ width: 900, height: 1500 }, 736, 1024, 'contain', 600)).toBe(1024);
    // Same tall portrait on iPad Mini in width mode overflows vertically for scrolling
    expect(computeVerticalPageHeight({ width: 900, height: 1500 }, 736, 1024, 'width', 600)).toBeCloseTo(
      (736 * 1500) / 900
    );
    // Desktop landscape (column 1888, viewport 1080): contain caps portrait at 1080 and fits wide spread cleanly
    expect(computeVerticalPageHeight({ width: 1000, height: 1414 }, 1888, 1080, 'contain', 600)).toBe(1080);
    expect(computeVerticalPageHeight({ width: 1600, height: 900 }, 1888, 1080, 'contain', 600)).toBeCloseTo(1062);
    // Height fit mode aligns strictly to viewportHeight regardless of aspect ratio
    expect(computeVerticalPageHeight({ width: 800, height: 2400 }, 400, 800, 'height', 500)).toBe(800);
    expect(computeVerticalPageHeight({ width: 1600, height: 900 }, 400, 800, 'height', 500)).toBe(800);
    // Missing dimensions fall back cleanly
    expect(computeVerticalPageHeight(undefined, 400, 800, 'contain', 480)).toBe(480);
  });

  it('computes aspect-preserving vertical contain boxes and short-archive auto-scroll thresholds', () => {
    // Tall portrait on iPad Mini (768x1024): height capped at 1024, width scales proportionally
    const ipadTall = computeVerticalContainBox({ width: 900, height: 1500 }, 768, 1024);
    expect(ipadTall).not.toBeNull();
    expect(ipadTall!.height).toBe(1024);
    expect(ipadTall!.width).toBeCloseTo(1024 * (900 / 1500));

    // Wide landscape on phone (390x844): width capped at 390, height scales proportionally
    const phoneWide = computeVerticalContainBox({ width: 1600, height: 900 }, 390, 844);
    expect(phoneWide).not.toBeNull();
    expect(phoneWide!.width).toBeCloseTo(390);
    expect(phoneWide!.height).toBeCloseTo(219.375);

    // Invalid inputs return null
    expect(computeVerticalContainBox(undefined, 390, 844)).toBeNull();
    expect(computeVerticalContainBox({ width: 1000, height: 1000 }, 0, 844)).toBeNull();

    // Short-archive threshold enforces 240px floor and scales at 60% of viewport height
    expect(computeShortArchiveAutoScrollThreshold(800)).toBe(480);
    expect(computeShortArchiveAutoScrollThreshold(300)).toBe(240);
  });

  it('computes edge spacers and centered scrollTop for short, normal, and tall pages', () => {
    // 300px tall page in 800px viewport -> 250px spacer centers page 1 at scrollTop=0
    expect(computeVerticalEdgeSpacer(300, 800, 0)).toBe(250);
    // Tall page taller than viewport -> collapses spacer to minPad
    expect(computeVerticalEdgeSpacer(1200, 800, 0)).toBe(0);
    expect(computeVerticalEdgeSpacer(1200, 800, 12)).toBe(12);

    // Centering a 300px page at y=1000 inside 800px viewport -> 1000 - 250 = 750
    expect(computeCenteredScrollTop(1000, 300, 800, 5000)).toBe(750);
    // Centering clamps to [0, maxScroll]
    expect(computeCenteredScrollTop(100, 300, 800, 5000)).toBe(0);
    expect(computeCenteredScrollTop(4950, 300, 800, 4600)).toBe(4600);
    // Page taller than viewport aligns to its top edge instead of skipping the top
    expect(computeCenteredScrollTop(1000, 1400, 800, 5000)).toBe(1000);
  });

  it('binary-searches the active page at viewport center across wildly mixed aspect ratios', () => {
    // Mixed spans: short landscape (200px), tall portrait (700px), short landscape (220px), square (400px) with 12px gaps
    const spans: VerticalSpan[] = [
      { top: 300, bottom: 500 },   // page 1 (200px)
      { top: 512, bottom: 1212 },  // page 2 (700px)
      { top: 1224, bottom: 1444 }, // page 3 (220px)
      { top: 1456, bottom: 1856 }, // page 4 (400px)
    ];
    const getSpan = (p: number) => spans[p - 1] ?? null;

    // Directly inside page 2 even though short page 3 is visible below
    expect(findCenterPageIndex(4, getSpan, 1100, 700, 1300)).toBe(2);
    // Inside gap between page 1 (500) and page 2 (512): symmetric at midpoint 506
    expect(findCenterPageIndex(4, getSpan, 505, 105, 1300)).toBe(1);
    expect(findCenterPageIndex(4, getSpan, 508, 108, 1300)).toBe(2);
    // Boundary clamps
    expect(findCenterPageIndex(4, getSpan, 400, 0, 1300)).toBe(1);
    expect(findCenterPageIndex(4, getSpan, 1656, 1300, 1300)).toBe(4);
  });

  it('steps page-by-page on normal pages and pans within tall pages before advancing', () => {
    // Normal page (500px in 800px viewport) advances directly to next/prev page
    expect(resolveVerticalStepAction('next', 2, 5, { top: 600, bottom: 1100 }, 450, 800, 3000)).toEqual({
      type: 'page',
      page: 3,
    });
    expect(resolveVerticalStepAction('prev', 1, 5, { top: 150, bottom: 650 }, 0, 800, 3000)).toEqual({
      type: 'boundary',
      edge: 'start',
    });

    // Tall page (2000px in 800px viewport) scrolls inside page first, then advances at bottom
    const tallSpan = { top: 500, bottom: 2500 };
    expect(resolveVerticalStepAction('next', 2, 5, tallSpan, 500, 800, 4000)).toEqual({
      type: 'scroll',
      top: 500 + 800 * 0.82,
    });
    expect(resolveVerticalStepAction('next', 2, 5, tallSpan, 1700, 800, 4000)).toEqual({
      type: 'page',
      page: 3,
    });
    // Going prev from bottom of tall page scrolls up within the page first
    expect(resolveVerticalStepAction('prev', 2, 5, tallSpan, 1700, 800, 4000)).toEqual({
      type: 'scroll',
      top: 1700 - 800 * 0.82,
    });
    // Once at top of tall page, prev moves to page 1
    expect(resolveVerticalStepAction('prev', 2, 5, tallSpan, 500, 800, 4000)).toEqual({
      type: 'page',
      page: 1,
    });
  });
});

describe('default reader settings', () => {
  it('defaults to single-ltr and contain fit mode', () => {
    expect(DEFAULT_SETTINGS.readingMode).toBe('single-ltr');
    expect(DEFAULT_SETTINGS.fitMode).toBe('contain');
    expect(
      DEFAULT_SETTINGS.autoScrollIntervalPresets[DEFAULT_SETTINGS.autoScrollIntervalPresetIndex]
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('readingQueue', () => {
  it('follows list order and falls back to random at list boundaries', async () => {
    clearReadingQueue();
    setReadingQueue(['a1', 'a2', 'a3'], 'a2');

    const next = await resolveAdjacentArchive('a2', 'next', async () => [mockArchive('rand1')]);
    expect(next).toEqual({ id: 'a3', isRandom: false });

    // At end of queue -> random fallback (excluding current 'a3')
    const afterEnd = await resolveAdjacentArchive('a3', 'next', async () => [
      mockArchive('a3'),
      mockArchive('rand1'),
    ]);
    expect(afterEnd).toEqual({ id: 'rand1', isRandom: true });

    // Going prev from random jump returns to 'a3'
    const back = await resolveAdjacentArchive('rand1', 'prev', async () => [mockArchive('rand2')]);
    expect(back).toEqual({ id: 'a3', isRandom: false });
  });

  it('falls back to random when no queue exists or id is not in queue', async () => {
    clearReadingQueue();
    const res = await resolveAdjacentArchive('lonely', 'prev', async () => [
      mockArchive('lonely'),
      mockArchive('other'),
    ]);
    expect(res).toEqual({ id: 'other', isRandom: true });
  });
});

describe('frequentTags', () => {
  it('combines recent read archives and local clicks while filtering noise namespaces', () => {
    const recent = [
      mockArchive('a1', {
        lastReadTime: 1700000100,
        tags: [
          { raw: 'date_added:1700000000', namespace: 'date_added', text: '1700000000' },
          { raw: 'artist:alice', namespace: 'artist', text: 'alice' },
          { raw: 'fantasy', namespace: '', text: 'fantasy' },
        ],
      }),
    ];
    const result = computeFrequentTags({
      recentArchives: recent,
      clickCounts: {
        'artist:bob': { namespace: 'artist', text: 'bob', count: 3, lastUsedAt: 1000 },
      },
      tagStats: [
        { namespace: 'source', text: 'http://example.com', count: 99 },
        { namespace: '', text: 'popular', count: 20 },
        { namespace: 'artist', text: 'alice', count: 5, hidden: false },
        { namespace: 'artist', text: 'bob', count: 3, hidden: false },
        { namespace: '', text: 'fantasy', count: 7, hidden: false },
      ],
      limit: 5,
    });

    expect(result.map((t) => t.text)).toEqual(['bob', 'alice', 'fantasy', 'popular']);
  });
});


