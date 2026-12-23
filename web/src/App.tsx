import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Archive, HomeShelf } from '@/api/types';
import { ToastHost } from '@/components/ToastHost';
import { LibraryView } from '@/features/library/LibraryView';
import { JobsProvider } from '@/stores/jobs';
import { useOverlays } from '@/stores/overlays';

const ReaderPage = lazy(() => import('@/features/reader/ReaderPage').then((m) => ({ default: m.ReaderPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const TagsPage = lazy(() => import('@/pages/TagsPage').then((m) => ({ default: m.TagsPage })));
const ArchiveDetailSheet = lazy(() =>
  import('@/features/details/ArchiveDetailSheet').then((m) => ({ default: m.ArchiveDetailSheet }))
);
const UploadModal = lazy(() =>
  import('@/features/operations/UploadModal').then((m) => ({ default: m.UploadModal }))
);
const HomeEditorModal = lazy(() =>
  import('@/features/library/HomeEditorModal').then((m) => ({ default: m.HomeEditorModal }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AppShellRoot() {
  const { detailArchive, closeDetails, uploadOpen, closeUpload, homeEditorState, closeHomeEditor } = useOverlays();

  // Retain the last open target while exit animations play, unmounting only after
  // Base UI fires onOpenChangeComplete(false). Refs guard against rapid re-open races.
  const [retainedDetail, setRetainedDetail] = useState<Archive | null>(null);
  const [uploadMounted, setUploadMounted] = useState(false);
  const [retainedHomeEditor, setRetainedHomeEditor] = useState<{ initialDraft?: HomeShelf } | null>(null);

  if (detailArchive && detailArchive !== retainedDetail) {
    setRetainedDetail(detailArchive);
  }
  if (uploadOpen && !uploadMounted) {
    setUploadMounted(true);
  }
  if (
    homeEditorState.open &&
    (!retainedHomeEditor || retainedHomeEditor.initialDraft !== homeEditorState.initialDraft)
  ) {
    setRetainedHomeEditor({ initialDraft: homeEditorState.initialDraft });
  }

  const detailOpenRef = useRef(false);
  const uploadOpenRef = useRef(false);
  const homeEditorOpenRef = useRef(false);

  useEffect(() => {
    detailOpenRef.current = detailArchive !== null;
    uploadOpenRef.current = uploadOpen;
    homeEditorOpenRef.current = homeEditorState.open;
  }, [detailArchive, uploadOpen, homeEditorState.open]);

  const activeDetail = detailArchive ?? retainedDetail;
  const activeHomeEditor = homeEditorState.open
    ? { initialDraft: homeEditorState.initialDraft }
    : retainedHomeEditor;

  return (
    <>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<LibraryView mode="all" />} />
          <Route path="/books" element={<LibraryView mode="books" />} />
          <Route path="/favorites" element={<LibraryView mode="favorites" />} />
          <Route path="/history" element={<LibraryView mode="history" />} />
          <Route path="/artists" element={<TagsPage key="artists" mode="artists" />} />
          <Route path="/tags" element={<TagsPage key="tags" mode="tags" />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/read/:id" element={<ReaderPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>

      {activeDetail && (
        <Suspense fallback={null}>
          <ArchiveDetailSheet
            archive={activeDetail}
            open={detailArchive !== null}
            onClose={closeDetails}
            onOpenChangeComplete={(nextOpen) => {
              if (!nextOpen && !detailOpenRef.current) setRetainedDetail(null);
            }}
          />
        </Suspense>
      )}
      {(uploadOpen || uploadMounted) && (
        <Suspense fallback={null}>
          <UploadModal
            open={uploadOpen}
            onClose={closeUpload}
            onOpenChangeComplete={(nextOpen) => {
              if (!nextOpen && !uploadOpenRef.current) setUploadMounted(false);
            }}
          />
        </Suspense>
      )}
      {activeHomeEditor && (
        <Suspense fallback={null}>
          <HomeEditorModal
            open={homeEditorState.open}
            initialDraft={activeHomeEditor.initialDraft}
            onClose={closeHomeEditor}
            onOpenChangeComplete={(nextOpen) => {
              if (!nextOpen && !homeEditorOpenRef.current) setRetainedHomeEditor(null);
            }}
          />
        </Suspense>
      )}
      <ToastHost />
    </>
  );
}

export function App() {
  // Scroll positions are restored per-page by useSessionScrollRestore;
  // disable the browser's own restoration so the two do not fight.
  useEffect(() => {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <JobsProvider>
        <BrowserRouter>
          <AppShellRoot />
        </BrowserRouter>
      </JobsProvider>
    </QueryClientProvider>
  );
}
