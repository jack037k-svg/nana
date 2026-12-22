import { useEffect, useRef, type RefObject } from 'react';

interface UseInfiniteScrollOptions {
  enabled: boolean;
  onLoadMore: () => void;
  rootMargin?: string;
}

/**
 * Observes a sentinel element and invokes `onLoadMore` when it nears the viewport.
 */
export function useInfiniteScroll(
  ref: RefObject<Element | null>,
  { enabled, onLoadMore, rootMargin = '400px 0px' }: UseInfiniteScrollOptions
) {
  const onLoadMoreRef = useRef(onLoadMore);
  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    const sentinel = ref.current;
    if (!sentinel || !enabled) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onLoadMoreRef.current();
        }
      },
      { rootMargin }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [ref, enabled, rootMargin]);
}
