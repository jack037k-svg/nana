import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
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

interface OverlayStoreData {
  detailArchive: Archive | null;
  uploadOpen: boolean;
  homeEditorState: HomeEditorState;
}

let detailOnCloseCb: (() => void) | undefined;

const useOverlayStore = create<OverlayStoreData>()(() => ({
  detailArchive: null,
  uploadOpen: false,
  homeEditorState: { open: false },
}));

const overlayActions: OverlayActionsValue = {
  openDetails: (archive, opts) => {
    detailOnCloseCb = opts?.onClose;
    useOverlayStore.setState({ detailArchive: archive });
  },
  closeDetails: () => {
    useOverlayStore.setState({ detailArchive: null });
    const cb = detailOnCloseCb;
    detailOnCloseCb = undefined;
    cb?.();
  },
  openUpload: () => {
    useOverlayStore.setState({ uploadOpen: true });
  },
  closeUpload: () => {
    useOverlayStore.setState({ uploadOpen: false });
  },
  openHomeEditor: (opts) => {
    useOverlayStore.setState({ homeEditorState: { open: true, initialDraft: opts?.initialDraft } });
  },
  closeHomeEditor: () => {
    useOverlayStore.setState({ homeEditorState: { open: false } });
  },
};

/** Stable overlay action dispatchers (does not re-render when overlays open/close). */
export function useOverlayActions(): OverlayActionsValue {
  return overlayActions;
}

/** Live overlay visibility/target state. */
export function useOverlayState(): OverlayStateValue {
  return useOverlayStore(
    useShallow((s) => ({
      detailArchive: s.detailArchive,
      isDetailOpen: s.detailArchive !== null,
      uploadOpen: s.uploadOpen,
      homeEditorState: s.homeEditorState,
    }))
  );
}

export function useOverlays(): OverlayContextValue {
  const state = useOverlayState();
  return { ...state, ...overlayActions };
}
