import { useEffect, useRef } from 'react';
import type { PageItem } from '@/api/types';
import { getPreloadWindow } from './engine';

interface UseReaderPreloaderOptions {
  pages: PageItem[];
  currentPage: number;
  preloadBehind: number;
  preloadAhead: number;
}

export function useReaderPreloader({
  pages,
  currentPage,
  preloadBehind,
  preloadAhead,
}: UseReaderPreloaderOptions) {
  const preloadedRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const totalPages = pages.length;

  useEffect(() => {
    if (totalPages === 0) return;
    const targets = getPreloadWindow(currentPage, totalPages, preloadBehind, preloadAhead);
    const keepUrls = new Set<string>();
    for (const pNum of targets) {
      const item = pages[pNum - 1];
      if (!item) continue;
      keepUrls.add(item.url);
      if (!preloadedRef.current.has(item.url)) {
        const img = new Image();
        img.decoding = 'async';
        img.src = item.url;
        preloadedRef.current.set(item.url, img);
      }
    }
    for (const url of Array.from(preloadedRef.current.keys())) {
      if (!keepUrls.has(url)) {
        const img = preloadedRef.current.get(url);
        if (img) img.src = '';
        preloadedRef.current.delete(url);
      }
    }
  }, [currentPage, totalPages, pages, preloadBehind, preloadAhead]);

  useEffect(() => {
    const map = preloadedRef.current;
    return () => {
      for (const img of map.values()) {
        img.src = '';
      }
      map.clear();
    };
  }, []);
}
