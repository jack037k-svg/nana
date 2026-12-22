import { useEffect, useRef } from 'react';
import type { PageItem } from '@/api/types';
import { getPreloadWindow, type PageDimensions } from './engine';

interface UseReaderPreloaderOptions {
  enabled?: boolean;
  pages: PageItem[];
  currentPage: number;
  preloadBehind: number;
  preloadAhead: number;
  onPageDimensions?: (pageNumber: number, dim: PageDimensions) => void;
}

function clearImageMap(map: Map<string, HTMLImageElement>) {
  for (const img of map.values()) {
    img.onload = null;
    img.onerror = null;
    img.src = '';
  }
  map.clear();
}

export function useReaderPreloader({
  enabled = true,
  pages,
  currentPage,
  preloadBehind,
  preloadAhead,
  onPageDimensions,
}: UseReaderPreloaderOptions) {
  const preloadedRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const onPageDimensionsRef = useRef(onPageDimensions);
  const totalPages = pages.length;

  useEffect(() => {
    onPageDimensionsRef.current = onPageDimensions;
  }, [onPageDimensions]);

  useEffect(() => {
    if (!enabled || totalPages === 0) {
      clearImageMap(preloadedRef.current);
      return;
    }
    const targets = getPreloadWindow(currentPage, totalPages, preloadBehind, preloadAhead);
    const keepUrls = new Set<string>();
    for (const pNum of targets) {
      const item = pages[pNum - 1];
      if (!item) continue;
      keepUrls.add(item.url);
      if (!preloadedRef.current.has(item.url)) {
        const img = new Image();
        img.decoding = 'async';
        const pageIndex = item.index;
        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            onPageDimensionsRef.current?.(pageIndex, {
              width: img.naturalWidth,
              height: img.naturalHeight,
            });
          }
        };
        img.src = item.url;
        preloadedRef.current.set(item.url, img);
      }
    }
    for (const url of Array.from(preloadedRef.current.keys())) {
      if (!keepUrls.has(url)) {
        const img = preloadedRef.current.get(url);
        if (img) {
          img.onload = null;
          img.onerror = null;
          img.src = '';
        }
        preloadedRef.current.delete(url);
      }
    }
  }, [enabled, currentPage, totalPages, pages, preloadBehind, preloadAhead]);

  useEffect(() => {
    const map = preloadedRef.current;
    return () => {
      clearImageMap(map);
    };
  }, []);
}
