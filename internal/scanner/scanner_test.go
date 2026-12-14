package scanner

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"nana/internal/archive"
	"nana/internal/metadata"
	"nana/internal/store"
	"nana/internal/thumb"
)

func createTinyCBZ(t *testing.T, p string, c color.RGBA) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	img.SetRGBA(0, 0, c)
	var jpg bytes.Buffer
	_ = jpeg.Encode(&jpg, img, nil)

	f, err := os.Create(p)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.Create("01.jpg")
	_, _ = w.Write(jpg.Bytes())
	_ = zw.Close()
	_ = f.Close()
}

func TestDifferentialScanAndMoveTracking(t *testing.T) {
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	createTinyCBZ(t, filepath.Join(contentDir, "dirA", "[AuthorA] Comic 1.cbz"), color.RGBA{255, 0, 0, 255})
	createTinyCBZ(t, filepath.Join(contentDir, "dirA", "[AuthorA] Comic 2.cbz"), color.RGBA{0, 255, 0, 255})

	st, err := store.Open(store.Options{
		DBPath:      filepath.Join(tmp, "nana.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()
	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	ext, _ := metadata.NewExtractor(metadata.DefaultRulesConfig())
	sc := New(Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})

	ctx := context.Background()

	// 1. Initial scan processes 2 files.
	s1, err := sc.ScanOnce(ctx)
	if err != nil || s1.Processed != 2 || s1.Skipped != 0 {
		t.Fatalf("initial scan mismatch: err=%v stats=%+v", err, s1)
	}

	// 2. Second scan skips both unchanged files (0 processed).
	s2, err := sc.ScanOnce(ctx)
	if err != nil || s2.Processed != 0 || s2.Skipped != 2 {
		t.Fatalf("second scan should skip unchanged: err=%v stats=%+v", err, s2)
	}

	// Capture public ID of Comic 1 and set reading progress.
	recsBefore, _ := st.ListAllActiveRecords(ctx)
	var comic1ID string
	for _, r := range recsBefore {
		if r.Title == "Comic 1" {
			comic1ID = r.PublicID
		}
	}
	if comic1ID == "" {
		t.Fatalf("Comic 1 not found")
	}
	_ = st.UpdateProgress(ctx, comic1ID, 1)

	// 3. Move Comic 1 to a new directory and rescan.
	oldPath := filepath.Join(contentDir, "dirA", "[AuthorA] Comic 1.cbz")
	newPath := filepath.Join(contentDir, "dirB", "Renamed Comic 1.cbz")
	if err := os.MkdirAll(filepath.Dir(newPath), 0o755); err != nil {
		t.Fatalf("mkdir dirB: %v", err)
	}
	if err := os.Rename(oldPath, newPath); err != nil {
		t.Fatalf("rename: %v", err)
	}

	s3, err := sc.ScanOnce(ctx)
	if err != nil || s3.Processed != 1 || s3.Skipped != 1 {
		t.Fatalf("move scan mismatch: err=%v stats=%+v", err, s3)
	}

	// Public ID and reading progress must be preserved across the move!
	arc, err := st.GetArchive(ctx, comic1ID)
	if err != nil {
		t.Fatalf("moved archive lost public ID %s: %v", comic1ID, err)
	}
	if arc.Filename != "dirB/Renamed Comic 1.cbz" || arc.Progress != 1 {
		t.Fatalf("unexpected moved archive state: relpath=%q progress=%d", arc.Filename, arc.Progress)
	}
}

func TestPurgeMissingRemovesOrphanThumbnailsAndClose(t *testing.T) {
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	cbzPath := filepath.Join(contentDir, "[Author] Orphan.cbz")
	createTinyCBZ(t, cbzPath, color.RGBA{10, 20, 30, 255})

	st, err := store.Open(store.Options{
		DBPath:      filepath.Join(tmp, "nana.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()
	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	ext, _ := metadata.NewExtractor(metadata.DefaultRulesConfig())
	sc := New(Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})
	defer sc.Close()

	ctx := context.Background()
	if _, err := sc.ScanOnce(ctx); err != nil {
		t.Fatalf("ScanOnce: %v", err)
	}
	recs, _ := st.ListAllActiveRecords(ctx)
	if len(recs) != 1 {
		t.Fatalf("expected 1 record, got %d", len(recs))
	}
	pubID := recs[0].PublicID

	// Generate cover thumbnail, then simulate long-missing archive (>24h ago).
	if _, _, err := tm.EnsureCover(ctx, pubID, cbzPath, 1, false, false); err != nil {
		t.Fatalf("EnsureCover: %v", err)
	}
	if !tm.CoverExists(pubID) {
		t.Fatalf("expected cover thumbnail to exist")
	}

	pool.Invalidate(cbzPath)
	if err := os.Remove(cbzPath); err != nil {
		t.Fatalf("remove cbz: %v", err)
	}
	oldMissing := time.Now().Add(-48 * time.Hour).Unix()
	if err := st.MarkMissing(ctx, []int64{recs[0].InternalID}, oldMissing); err != nil {
		t.Fatalf("MarkMissing: %v", err)
	}
	if _, err := sc.ScanOnce(ctx); err != nil {
		t.Fatalf("ScanOnce purge: %v", err)
	}
	if tm.CoverExists(pubID) {
		t.Fatalf("expected orphaned cover thumbnail to be removed after missing purge")
	}
}

func TestConcurrentScansQueuedJobsAndWatcherClose(t *testing.T) {
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	for i := 0; i < 6; i++ {
		createTinyCBZ(t, filepath.Join(contentDir, fmt.Sprintf("[Author] Book %d.cbz", i)), color.RGBA{uint8(i * 40), 100, 150, 255})
	}

	st, err := store.Open(store.Options{
		DBPath:      filepath.Join(tmp, "nana.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()

	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	defer tm.Close()

	ext, _ := metadata.NewExtractor(metadata.DefaultRulesConfig())
	sc := New(Options{
		ContentDir:   contentDir,
		Store:        st,
		Pool:         pool,
		Thumbs:       tm,
		Extractor:    ext,
		WatchFS:      true,
		ScanInterval: 40 * time.Millisecond,
		Workers:      2,
	})

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()
	sc.StartBackground(bgCtx)

	// Trigger fsnotify events while queueing jobs concurrently with shutdown.
	createTinyCBZ(t, filepath.Join(contentDir, "[Author] LiveAdded.cbz"), color.RGBA{255, 255, 0, 255})

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			ctx := context.Background()
			switch idx % 3 {
			case 0:
				_, _ = sc.QueueScan(ctx)
			case 1:
				_, _ = sc.QueueRegenThumbs(ctx, false)
			case 2:
				_, _ = sc.QueueReapplyRules(ctx)
			}
		}(i)
	}

	time.Sleep(30 * time.Millisecond)
	sc.Close()
	wg.Wait()

	// After Close, queueing new jobs must cleanly reject with context.Canceled without racing bgWG.
	if _, err := sc.QueueScan(context.Background()); err != context.Canceled {
		t.Fatalf("expected context.Canceled from QueueScan after Close, got %v", err)
	}
}

func writeTinyJPEG(t *testing.T, p string, c color.RGBA) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	img.SetRGBA(0, 0, c)
	var jpg bytes.Buffer
	_ = jpeg.Encode(&jpg, img, nil)
	if err := os.WriteFile(p, jpg.Bytes(), 0o644); err != nil {
		t.Fatalf("write jpeg: %v", err)
	}
}

func TestImageFolderScanDiffAndMoveTracking(t *testing.T) {
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")

	// Parent folder has a stray cover.jpg alongside a CBZ and a leaf image folder.
	writeTinyJPEG(t, filepath.Join(contentDir, "dirA", "cover.jpg"), color.RGBA{10, 10, 10, 255})
	createTinyCBZ(t, filepath.Join(contentDir, "dirA", "[AuthorA] Comic 1.cbz"), color.RGBA{255, 0, 0, 255})
	folderPath := filepath.Join(contentDir, "dirA", "[AuthorA] Folder Comic Vol.1.5")
	writeTinyJPEG(t, filepath.Join(folderPath, "001.jpg"), color.RGBA{0, 255, 0, 255})
	writeTinyJPEG(t, filepath.Join(folderPath, "002.jpg"), color.RGBA{0, 0, 255, 255})

	st, err := store.Open(store.Options{
		DBPath:      filepath.Join(tmp, "nana.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()
	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	defer tm.Close()
	ext, _ := metadata.NewExtractor(metadata.DefaultRulesConfig())
	sc := New(Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})
	defer sc.Close()

	ctx := context.Background()

	// 1. Initial scan registers 1 CBZ + 1 leaf folder (parent dirA is ignored).
	s1, err := sc.ScanOnce(ctx)
	if err != nil || s1.TotalFiles != 2 || s1.Processed != 2 || s1.Skipped != 0 {
		t.Fatalf("initial scan mismatch: err=%v stats=%+v", err, s1)
	}

	// 2. Second scan skips both unchanged items.
	s2, err := sc.ScanOnce(ctx)
	if err != nil || s2.Processed != 0 || s2.Skipped != 2 {
		t.Fatalf("second scan should skip unchanged: err=%v stats=%+v", err, s2)
	}

	recs, _ := st.ListAllActiveRecords(ctx)
	var folderID string
	for _, r := range recs {
		if r.Extension == archive.DirExtension {
			folderID = r.PublicID
			if r.Title != "Folder Comic Vol.1.5" || r.PageCount != 2 {
				t.Fatalf("unexpected folder record: %+v", r)
			}
		}
	}
	if folderID == "" {
		t.Fatalf("folder archive not found in DB")
	}
	_ = st.UpdateProgress(ctx, folderID, 2)

	// 3. Add a 3rd page -> differential scan detects change and updates page_count to 3.
	writeTinyJPEG(t, filepath.Join(folderPath, "003.jpg"), color.RGBA{255, 255, 0, 255})
	s3, err := sc.ScanOnce(ctx)
	if err != nil || s3.Processed != 1 || s3.Skipped != 1 {
		t.Fatalf("rescan after page add mismatch: err=%v stats=%+v", err, s3)
	}
	arc, err := st.GetArchive(ctx, folderID)
	if err != nil || arc.PageCount != 3 || arc.Progress != 2 {
		t.Fatalf("after page add: err=%v arc=%+v", err, arc)
	}

	// 4. Move folder to a new directory -> fingerprint preserves PublicID and Progress.
	movedPath := filepath.Join(contentDir, "dirB", "Renamed Folder Comic")
	if err := os.MkdirAll(filepath.Dir(movedPath), 0o755); err != nil {
		t.Fatalf("mkdir dirB: %v", err)
	}
	if err := os.Rename(folderPath, movedPath); err != nil {
		t.Fatalf("rename folder: %v", err)
	}
	s4, err := sc.ScanOnce(ctx)
	if err != nil || s4.Processed != 1 || s4.Skipped != 1 {
		t.Fatalf("move scan mismatch: err=%v stats=%+v", err, s4)
	}
	arcAfterMove, err := st.GetArchive(ctx, folderID)
	if err != nil || arcAfterMove.Progress != 2 || arcAfterMove.Extension != archive.DirExtension {
		t.Fatalf("move did not preserve folder archive state: err=%v arc=%+v", err, arcAfterMove)
	}
}
