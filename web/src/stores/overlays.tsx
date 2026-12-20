import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { Archive, HomeShelf } from '@/api/types';

export interface OpenDetailsOptions {
  onClose?: () => void;
}

export interface HomeEditorState {
  open: boolean;
  initialDraft?: HomeShelf;
}

export interface OverlayContextValue {
  detailArchive: Archive | null;
  isDetailOpen: boolean;
  uploadOpen: boolean;
  homeEditorState: HomeEditorState;
  openDetails: (archive: Archive, opts?: OpenDetailsOptions) => void;
  closeDetails: () => void;
  openUpload: () => void;
  closeUpload: () => void;
  openHomeEditor: (opts?: { initialDraft?: HomeShelf }) => void;
  closeHomeEditor: () => void;
}

const OverlayContext = createContext<OverlayContextValue | null>(null);

export function OverlayProvider({ children }: { children: React.ReactNode }) {
  const [detailArchive, setDetailArchive] = useState<Archive | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [homeEditorState, setHomeEditorState] = useState<HomeEditorState>({ open: false });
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
  const openHomeEditor = useCallback((opts?: { initialDraft?: HomeShelf }) => {
    setHomeEditorState({ open: true, initialDraft: opts?.initialDraft });
  }, []);
  const closeHomeEditor = useCallback(() => {
    setHomeEditorState({ open: false });
  }, []);

  const value = useMemo<OverlayContextValue>(
    () => ({
      detailArchive,
      isDetailOpen: detailArchive !== null,
      uploadOpen,
      homeEditorState,
      openDetails,
      closeDetails,
      openUpload,
      closeUpload,
      openHomeEditor,
      closeHomeEditor,
    }),
    [
      detailArchive,
      uploadOpen,
      homeEditorState,
      openDetails,
      closeDetails,
      openUpload,
      closeUpload,
      openHomeEditor,
      closeHomeEditor,
    ]
  );

  return <OverlayContext.Provider value={value}>{children}</OverlayContext.Provider>;
}

export function useOverlays(): OverlayContextValue {
  const ctx = useContext(OverlayContext);
  if (!ctx) throw new Error('useOverlays must be used inside OverlayProvider');
  return ctx;
}
