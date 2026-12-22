import { useCallback, useEffect, useRef, useState } from 'react';

interface WebkitDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as WebkitDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

function requestRootFullscreen(): Promise<void> | undefined {
  const el = document.documentElement as WebkitElement;
  if (el.requestFullscreen) return el.requestFullscreen();
  const res = el.webkitRequestFullscreen?.();
  return res instanceof Promise ? res : undefined;
}

function exitDocFullscreen(): Promise<void> | undefined {
  const doc = document as WebkitDocument;
  if (doc.exitFullscreen) return doc.exitFullscreen();
  const res = doc.webkitExitFullscreen?.();
  return res instanceof Promise ? res : undefined;
}

export function useReaderFullscreen(autoFullscreen: boolean) {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(getFullscreenElement()));
  const enteredByReaderRef = useRef(false);

  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(getFullscreenElement());
      setIsFullscreen(active);
      if (!active) enteredByReaderRef.current = false;
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    if (autoFullscreen && !getFullscreenElement()) {
      enteredByReaderRef.current = true;
      requestRootFullscreen()?.catch(() => {
        enteredByReaderRef.current = false;
      });
    }
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, [autoFullscreen]);

  useEffect(() => {
    return () => {
      if (enteredByReaderRef.current && getFullscreenElement()) {
        enteredByReaderRef.current = false;
        exitDocFullscreen()?.catch(() => {});
      }
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (getFullscreenElement()) {
      enteredByReaderRef.current = false;
      exitDocFullscreen()?.catch(() => {});
    } else {
      enteredByReaderRef.current = true;
      requestRootFullscreen()?.catch(() => {
        enteredByReaderRef.current = false;
      });
    }
  }, []);

  return { isFullscreen, toggleFullscreen };
}
