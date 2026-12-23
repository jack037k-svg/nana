import { useEffect, useRef } from 'react';
import type { FitMode } from '@/stores/settings';
import { updateSettings } from '@/stores/settings';
import { useI18n } from '@/i18n';
import { useJobActions } from '@/stores/jobs';

interface UseReaderKeyboardOptions {
  rtl: boolean;
  isVertical: boolean;
  fitMode: FitMode;
  spreadCoverOffset: boolean;
  isDetailOpen: boolean;
  showThumbs: boolean;
  showQuickSettings: boolean;
  endPageEdge: 'start' | 'end' | null;
  autoScrollActive: boolean;
  isZoomed: boolean;
  onResetZoom: () => void;
  goNext: () => void;
  goPrev: () => void;
  toggleFullscreen: () => void;
  stopAutoScroll: () => void;
  onDismissEndPage: () => void;
  onCloseThumbs: () => void;
  onCloseQuickSettings: () => void;
  onExit: () => void;
}

function isInteractiveInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  if (target.isContentEditable) return true;
  if (target.getAttribute('role') === 'slider') return true;
  return false;
}

export function useReaderKeyboard(options: UseReaderKeyboardOptions) {
  const { t } = useI18n();
  const { notify } = useJobActions();
  const wheelLockRef = useRef(0);
  const latestRef = useRef({ ...options, t, notify });

  useEffect(() => {
    latestRef.current = { ...options, t, notify };
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = latestRef.current;

      if (
        e.key === 'Escape' &&
        !s.isDetailOpen &&
        (s.endPageEdge || s.showThumbs || s.showQuickSettings || s.autoScrollActive)
      ) {
        if (s.endPageEdge) s.onDismissEndPage();
        else if (s.showThumbs) s.onCloseThumbs();
        else if (s.showQuickSettings) s.onCloseQuickSettings();
        else s.stopAutoScroll();
        return;
      }

      if (
        e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') &&
        s.isZoomed &&
        !s.isDetailOpen &&
        !s.showThumbs &&
        !s.showQuickSettings &&
        !s.endPageEdge &&
        !isInteractiveInputTarget(e.target)
      ) {
        e.preventDefault();
        s.onResetZoom();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (s.isDetailOpen || isInteractiveInputTarget(e.target)) return;

      switch (e.key) {
        case 'ArrowLeft':
        case 'a':
        case 'A':
          e.preventDefault();
          if (s.rtl) s.goNext();
          else s.goPrev();
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          e.preventDefault();
          if (s.rtl) s.goPrev();
          else s.goNext();
          break;
        case ' ':
        case 'PageDown':
          if (!s.isVertical) {
            e.preventDefault();
            if (e.key === ' ' && e.shiftKey) s.goPrev();
            else s.goNext();
          }
          break;
        case 'PageUp':
          if (!s.isVertical) {
            e.preventDefault();
            s.goPrev();
          }
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          s.toggleFullscreen();
          break;
        case 'o':
        case 'O': {
          e.preventDefault();
          const next = !s.spreadCoverOffset;
          updateSettings({ spreadCoverOffset: next });
          s.notify(
            s.t('reader.coverOffsetToast', {
              state: s.t(next ? 'common.on' : 'common.off'),
            })
          );
          break;
        }
        case 'Escape':
          s.onExit();
          break;
      }
    };

    const onWheel = (e: WheelEvent) => {
      const s = latestRef.current;
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.defaultPrevented ||
        s.isZoomed ||
        Boolean(s.endPageEdge) ||
        s.isVertical ||
        s.isDetailOpen ||
        s.showThumbs ||
        s.showQuickSettings ||
        s.fitMode !== 'contain'
      ) {
        return;
      }
      const now = Date.now();
      if (now - wheelLockRef.current < 160) return;
      if (Math.abs(e.deltaY) > 25) {
        wheelLockRef.current = now;
        if (e.deltaY > 0) s.goNext();
        else s.goPrev();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);
}
