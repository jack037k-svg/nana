import { useEffect, useState, type RefObject } from 'react';

interface UseInViewOnceOptions {
  rootMargin?: string;
  initialInView?: boolean;
}

/**
 * Latches to `true` once the observed element enters (or approaches) the viewport.
 * Falls back to `true` immediately when IntersectionObserver is unavailable.
 */
export function useInViewOnce(
  ref: RefObject<Element | null>,
  { rootMargin = '350px 0px', initialInView = false }: UseInViewOnceOptions = {}
): boolean {
  const [inView, setInView] = useState(
    () => initialInView || typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    if (inView) return;
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, ref, rootMargin]);

  return inView;
}
