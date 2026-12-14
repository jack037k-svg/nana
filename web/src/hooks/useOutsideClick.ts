import { useEffect, useRef, type RefObject } from 'react';

/**
 * Invokes `onOutsideClick` on document `mousedown` outside `ref` while `enabled` is true.
 */
export function useOutsideClick(
  ref: RefObject<Element | null>,
  onOutsideClick: () => void,
  enabled = true
) {
  const callbackRef = useRef(onOutsideClick);
  callbackRef.current = onOutsideClick;

  useEffect(() => {
    if (!enabled) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        callbackRef.current();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [ref, enabled]);
}
