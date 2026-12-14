import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import type { Archive } from '@/api/types';
import { ArchiveCard } from '@/components/ArchiveCard';
import { useI18n } from '@/i18n';
import { BREAKPOINT_LG, BREAKPOINT_SM } from '@/lib/breakpoints';
import { useSettings } from '@/stores/settings';

interface VirtualArchiveGridProps {
  archives: Archive[];
  bookmarkedIds: Set<string>;
  onOpen: (archive: Archive) => void;
  onDetails: (archive: Archive) => void;
  onToggleBookmark?: (archive: Archive) => void;
}

export const VirtualArchiveGrid = memo(function VirtualArchiveGrid({
  archives,
  bookmarkedIds,
  onOpen,
  onDetails,
  onToggleBookmark,
}: VirtualArchiveGridProps) {
  const settings = useSettings();
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const marginRafRef = useRef<number | null>(null);
  const hasMountedMeasureRef = useRef(false);
  const [width, setWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1024));
  const [scrollMargin, setScrollMargin] = useState(0);
  const [layoutReady, setLayoutReady] = useState(false);

  const scheduleMarginUpdate = useCallback(() => {
    if (marginRafRef.current !== null) return;
    marginRafRef.current = window.requestAnimationFrame(() => {
      marginRafRef.current = null;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        const nextWidth = Math.round(rect.width);
        setWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      }
      const nextMargin = Math.round(rect.top + window.scrollY);
      setScrollMargin((prev) => (prev === nextMargin ? prev : nextMargin));
      setLayoutReady(true);
    });
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === el) {
          const raw = entry.contentRect.width;
          if (raw && raw > 0) {
            const rounded = Math.round(raw);
            setWidth((prev) => (prev === rounded ? prev : rounded));
          }
        }
      }
      scheduleMarginUpdate();
    });

    ro.observe(el);
    if (el.parentElement) {
      ro.observe(el.parentElement);
    }
    window.addEventListener('resize', scheduleMarginUpdate);
    scheduleMarginUpdate();

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', scheduleMarginUpdate);
      if (marginRafRef.current !== null) {
        window.cancelAnimationFrame(marginRafRef.current);
        marginRafRef.current = null;
      }
    };
  }, [scheduleMarginUpdate]);

  useEffect(() => {
    scheduleMarginUpdate();
  }, [archives.length, width, settings.viewMode, scheduleMarginUpdate]);

  const isList = settings.viewMode === 'list';
  const columns = isList
    ? width >= BREAKPOINT_LG
      ? 2
      : 1
    : width < BREAKPOINT_SM
      ? settings.gridColumnsMobile
      : width < BREAKPOINT_LG
        ? 4
        : settings.gridColumnsDesktop;

  const rowCount = Math.ceil(archives.length / columns);
  const gap = isList ? 10 : width < BREAKPOINT_SM ? 8 : 14;
  const estItemWidth = Math.max(100, (width - gap * (columns - 1)) / columns);
  const estRowHeight = isList ? 124 : Math.round(estItemWidth * 1.5) + gap;

  const virtualizer = useWindowVirtualizer({
    count: rowCount,
    estimateSize: () => estRowHeight,
    overscan: width < BREAKPOINT_SM ? 2 : 4,
    scrollMargin,
  });

  useEffect(() => {
    if (!hasMountedMeasureRef.current) {
      hasMountedMeasureRef.current = true;
      return;
    }
    virtualizer.measure();
  }, [virtualizer, estRowHeight, isList, columns]);

  if (archives.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[var(--border)] py-20 text-center text-sm text-[var(--fg-muted)]">
        {t('library.empty')}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="w-full">
      <div
        className="relative w-full"
        style={{ height: `${layoutReady ? virtualizer.getTotalSize() : rowCount * estRowHeight}px` }}
      >
        {layoutReady &&
          virtualizer.getVirtualItems().map((vRow) => {
            const startIdx = vRow.index * columns;
            const rowItems = archives.slice(startIdx, startIdx + columns);
            return (
              <div
                key={vRow.key}
                data-index={vRow.index}
                ref={isList ? virtualizer.measureElement : undefined}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${vRow.start - virtualizer.options.scrollMargin}px)`,
                  paddingBottom: `${gap}px`,
                }}
              >
                <div
                  className="grid"
                  style={{
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    gap: `${gap}px`,
                  }}
                >
                  {rowItems.map((arc) => (
                    <ArchiveCard
                      key={arc.id}
                      archive={arc}
                      viewMode={settings.viewMode}
                      isBookmarked={bookmarkedIds.has(arc.id)}
                      onOpen={onOpen}
                      onDetails={onDetails}
                      onToggleBookmark={onToggleBookmark}
                    />
                  ))}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
});
