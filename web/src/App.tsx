import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastHost } from '@/components/ToastHost';
import { LibraryView } from '@/features/library/LibraryView';
import { JobsProvider } from '@/stores/jobs';
import { OverlayProvider, useOverlays } from '@/stores/overlays';

const ReaderPage = lazy(() => import('@/features/reader/ReaderPage').then((m) => ({ default: m.ReaderPage })));
const CategoriesPage = lazy(() => import('@/pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const TagsPage = lazy(() => import('@/pages/TagsPage').then((m) => ({ default: m.TagsPage })));
const TankoubonListView = lazy(() =>
  import('@/features/tankoubons/TankoubonListView').then((m) => ({ default: m.TankoubonListView }))
);
const TankoubonDetailView = lazy(() =>
  import('@/features/tankoubons/TankoubonDetailView').then((m) => ({ default: m.TankoubonDetailView }))
);
const ArchiveDetailSheet = lazy(() =>
  import('@/features/details/ArchiveDetailSheet').then((m) => ({ default: m.ArchiveDetailSheet }))
);
const UploadModal = lazy(() =>
  import('@/features/operations/UploadModal').then((m) => ({ default: m.UploadModal }))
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
  const { detailArchive, closeDetails, uploadOpen, closeUpload } = useOverlays();

  return (
    <>
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<LibraryView mode="all" />} />
          <Route path="/favorites" element={<LibraryView mode="favorites" />} />
          <Route path="/history" element={<LibraryView mode="history" />} />
          <Route path="/categories" element={<CategoriesPage />} />
          <Route path="/tankoubons" element={<TankoubonListView />} />
          <Route path="/tankoubons/:tankId" element={<TankoubonDetailView />} />
          <Route path="/artists" element={<TagsPage mode="artists" />} />
          <Route path="/tags" element={<TagsPage mode="tags" />} />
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
      <ToastHost />
    </>
  );
}

export function App() {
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
