import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { Archive, HomeShelf } from '@/api/types';

export interface OpenDetailsOptions {
  onClose?: () => void;
}

export interface HomeEditorState {
  open: boolean;
  initialDraft?: HomeShelf;
}

export interface OverlayStateValue {
  detailArchive: Archive | null;
  isDetailOpen: boolean;
  uploadOpen: boolean;
  homeEditorState: HomeEditorState;
}

export interface OverlayActionsValue {
  openDetails: (archive: Archive, opts?: OpenDetailsOptions) => void;
  closeDetails: () => void;
  openUpload: () => void;
  closeUpload: () => void;
  openHomeEditor: (opts?: { initialDraft?: HomeShelf }) => void;
  closeHomeEditor: () => void;
}

export type OverlayContextValue = OverlayStateValue & OverlayActionsValue;

const OverlayStateContext = createContext<OverlayStateValue | null>(null);
const OverlayActionsContext = createContext<OverlayActionsValue | null>(null);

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

  const actionsValue = useMemo<OverlayActionsValue>(
    () => ({
      openDetails,
      closeDetails,
      openUpload,
      closeUpload,
      openHomeEditor,
      closeHomeEditor,
    }),
    [openDetails, closeDetails, openUpload, closeUpload, openHomeEditor, closeHomeEditor]
  );

  const stateValue = useMemo<OverlayStateValue>(
    () => ({
      detailArchive,
      isDetailOpen: detailArchive !== null,
      uploadOpen,
      homeEditorState,
    }),
    [detailArchive, uploadOpen, homeEditorState]
  );

  return (
    <OverlayActionsContext.Provider value={actionsValue}>
      <OverlayStateContext.Provider value={stateValue}>{children}</OverlayStateContext.Provider>
    </OverlayActionsContext.Provider>
  );
}

/** Stable overlay action dispatchers (does not re-render when overlays open/close). */
export function useOverlayActions(): OverlayActionsValue {
  const ctx = useContext(OverlayActionsContext);
  if (!ctx) throw new Error('useOverlayActions must be used inside OverlayProvider');
  return ctx;
}

/** Live overlay visibility/target state. */
export function useOverlayState(): OverlayStateValue {
  const ctx = useContext(OverlayStateContext);
  if (!ctx) throw new Error('useOverlayState must be used inside OverlayProvider');
  return ctx;
}

export function useOverlays(): OverlayContextValue {
  const state = useOverlayState();
  const actions = useOverlayActions();
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}
