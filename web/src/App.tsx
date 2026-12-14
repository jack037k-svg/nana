import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastHost } from '@/components/ToastHost';
import { ArchiveDetailSheet } from '@/features/details/ArchiveDetailSheet';
import { LibraryView } from '@/features/library/LibraryView';
import { UploadModal } from '@/features/operations/UploadModal';
import { ReaderPage } from '@/features/reader/ReaderPage';
import { TankoubonDetailView } from '@/features/tankoubons/TankoubonDetailView';
import { TankoubonListView } from '@/features/tankoubons/TankoubonListView';
import { CategoriesPage } from '@/pages/CategoriesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { TagsPage } from '@/pages/TagsPage';
import { JobsProvider } from '@/stores/jobs';
import { OverlayProvider, useOverlays } from '@/stores/overlays';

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

      <ArchiveDetailSheet archive={detailArchive} onClose={closeDetails} />
      <UploadModal open={uploadOpen} onClose={closeUpload} />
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
