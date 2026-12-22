import { useEffect, useRef, type RefObject } from 'react';

/**
 * Invokes `onOutsideClick` on document `pointerdown` outside `ref` while `enabled` is true.
 */
export function useOutsideClick(
  ref: RefObject<Element | null>,
  onOutsideClick: () => void,
  enabled = true
) {
  const callbackRef = useRef(onOutsideClick);
  useEffect(() => {
    callbackRef.current = onOutsideClick;
  }, [onOutsideClick]);

  useEffect(() => {
    if (!enabled) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        callbackRef.current();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [ref, enabled]);
}
