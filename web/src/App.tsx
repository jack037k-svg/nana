import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastHost } from '@/components/ToastHost';
import { LibraryView } from '@/features/library/LibraryView';
import { JobsProvider } from '@/stores/jobs';
import { OverlayProvider, useOverlays } from '@/stores/overlays';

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

      {detailArchive && (
        <Suspense fallback={null}>
          <ArchiveDetailSheet archive={detailArchive} onClose={closeDetails} />
        </Suspense>
      )}
      {uploadOpen && (
        <Suspense fallback={null}>
          <UploadModal open={uploadOpen} onClose={closeUpload} />
        </Suspense>
      )}
      {homeEditorState.open && (
        <Suspense fallback={null}>
          <HomeEditorModal
            open={homeEditorState.open}
            initialDraft={homeEditorState.initialDraft}
            onClose={closeHomeEditor}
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
        <OverlayProvider>
          <BrowserRouter>
            <AppShellRoot />
          </BrowserRouter>
        </OverlayProvider>
      </JobsProvider>
    </QueryClientProvider>
  );
}
