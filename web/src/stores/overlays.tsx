import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { Archive } from '@/api/types';

export interface OpenDetailsOptions {
  onClose?: () => void;
}

export interface OverlayContextValue {
  detailArchive: Archive | null;
  isDetailOpen: boolean;
  uploadOpen: boolean;
  openDetails: (archive: Archive, opts?: OpenDetailsOptions) => void;
  closeDetails: () => void;
  openUpload: () => void;
  closeUpload: () => void;
}

const OverlayContext = createContext<OverlayContextValue | null>(null);

export function OverlayProvider({ children }: { children: React.ReactNode }) {
  const [detailArchive, setDetailArchive] = useState<Archive | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const detailOnCloseRef = useRef<(() => void) | undefined>(undefined);

  const openDetails = useCallback((archive: Archive, opts?: OpenDetailsOptions) => {
    detailOnCloseRef.current = opts?.onClose;
    setDetailArchive(archive);
  }, []);

  const closeDetails = useCallback(() => {
    setDetailArchive(null);
    const cb = detailOnCloseRef.current;
    detailOnCloseRef.current = undefined;
    cb?.();
  }, []);

  const openUpload = useCallback(() => setUploadOpen(true), []);
  const closeUpload = useCallback(() => setUploadOpen(false), []);

  const value = useMemo<OverlayContextValue>(
    () => ({
      detailArchive,
      isDetailOpen: detailArchive !== null,
      uploadOpen,
      openDetails,
      closeDetails,
      openUpload,
      closeUpload,
    }),
    [detailArchive, uploadOpen, openDetails, closeDetails, openUpload, closeUpload]
  );

  return <OverlayContext.Provider value={value}>{children}</OverlayContext.Provider>;
}

export function useOverlays(): OverlayContextValue {
  const ctx = useContext(OverlayContext);
  if (!ctx) throw new Error('useOverlays must be used inside OverlayProvider');
  return ctx;
}
