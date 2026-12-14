package library

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"

	"nana/internal/archive"
	"nana/internal/jobs"
	"nana/internal/metadata"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
)

func setupTestService(t *testing.T) (*Service, *store.Store, string) {
	t.Helper()
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	if err := os.MkdirAll(contentDir, 0o755); err != nil {
		t.Fatalf("mkdir content: %v", err)
	}

	st, err := store.Open(store.Options{
		DBPath:          filepath.Join(tmp, "nana.db"),
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 100,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	pool := archive.NewPool(8, time.Minute)
	t.Cleanup(pool.Close)

	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	t.Cleanup(tm.Close)

	ext, err := metadata.NewExtractor(metadata.DefaultRulesConfig())
	if err != nil {
		t.Fatalf("metadata.NewExtractor: %v", err)
	}

	runner := jobs.NewRunner(st)
	t.Cleanup(runner.Close)

	sc := scanner.New(scanner.Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})
	t.Cleanup(sc.Close)

	svc := New(Options{
		Root:      sc.Root(),
		Store:     st,
		Pool:      pool,
		Thumbs:    tm,
		Extractor: ext,
		Scanner:   sc,
		Jobs:      runner,
		Workers:   2,
	})
	return svc, st, contentDir
}

func writeTestCBZ(t *testing.T, dst string, pages int) {
	t.Helper()
	f, err := os.Create(dst)
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	if pages > 0 {
		img := image.NewRGBA(image.Rect(0, 0, 32, 32))
		img.SetRGBA(0, 0, color.RGBA{100, 150, 200, 255})
		var jpg bytes.Buffer
		_ = jpeg.Encode(&jpg, img, nil)
		for i := 1; i <= pages; i++ {
			w, _ := zw.Create("001.jpg")
			_, _ = w.Write(jpg.Bytes())
		}
	} else {
		w, _ := zw.Create("readme.txt")
		_, _ = w.Write([]byte("no images"))
	}
	_ = zw.Close()
	_ = f.Close()
}

func TestCommitUploadedFileRejectsEmptyArchiveAndDeletesCleanly(t *testing.T) {
	svc, st, _ := setupTestService(t)
	ctx := context.Background()

	// 1. 0-page ZIP must fail with store.ErrInvalidInput and not commit.
	emptyTmp, err := svc.CreateUploadTempFile()
	if err != nil {
		t.Fatalf("CreateUploadTempFile: %v", err)
	}
	emptyPath := emptyTmp.Name()
	_ = emptyTmp.Close()
	defer os.Remove(emptyPath)
	writeTestCBZ(t, emptyPath, 0)

	if _, committed, err := svc.CommitUploadedFile(ctx, emptyPath, "empty.cbz", UploadMetadata{}); !errors.Is(err, store.ErrInvalidInput) || committed {
		t.Fatalf("expected ErrInvalidInput & committed=false for 0-page zip, got committed=%v err=%v", committed, err)
	}

	// 2. Valid 1-page CBZ commits, indexes, applies metadata, and DeleteArchive cleans up DB + disk.
	okTmp, err := svc.CreateUploadTempFile()
	if err != nil {
		t.Fatalf("CreateUploadTempFile: %v", err)
	}
	okPath := okTmp.Name()
	_ = okTmp.Close()
	writeTestCBZ(t, okPath, 1)

	pubID, committed, err := svc.CommitUploadedFile(ctx, okPath, "[Artist] Sample.cbz", UploadMetadata{
		Title: "Custom Title",
		Tags:  "genre:sci-fi",
	})
	if err != nil || !committed || pubID == "" {
		t.Fatalf("CommitUploadedFile valid: id=%q committed=%v err=%v", pubID, committed, err)
	}
	arc, err := st.GetArchive(ctx, pubID)
	if err != nil || arc.Title != "Custom Title" {
		t.Fatalf("GetArchive after upload: err=%v arc=%+v", err, arc)
	}
	abs, err := svc.Root().AbsPath(arc.Filename)
	if err != nil {
		t.Fatalf("AbsPath: %v", err)
	}

	if err := svc.DeleteArchive(ctx, pubID); err != nil {
		t.Fatalf("DeleteArchive: %v", err)
	}
	if _, err := os.Stat(abs); !os.IsNotExist(err) {
		t.Fatalf("expected uploaded file to be removed on DeleteArchive, err=%v", err)
	}
}

func TestQueueScanReapplyRulesAndRegenThumbsJobs(t *testing.T) {
	svc, st, contentDir := setupTestService(t)
	ctx := context.Background()

	writeTestCBZ(t, filepath.Join(contentDir, "[Author] Book One.cbz"), 1)

	waitJob := func(jobID int64) {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for {
			js, err := st.GetJob(ctx, jobID)
			if err != nil {
				t.Fatalf("GetJob(%d): %v", jobID, err)
			}
			if js.State == "finished" {
				return
			}
			if js.State == "failed" || js.State == "cancelled" || time.Now().After(deadline) {
				t.Fatalf("job %d did not finish cleanly: %+v", jobID, js)
			}
			time.Sleep(15 * time.Millisecond)
		}
	}

	scanID, already, err := svc.QueueScan(ctx)
	if err != nil || already || scanID <= 0 {
		t.Fatalf("QueueScan: id=%d already=%v err=%v", scanID, already, err)
	}
	waitJob(scanID)

	ruleID, already, err := svc.QueueReapplyRules(ctx)
	if err != nil || already || ruleID <= 0 {
		t.Fatalf("QueueReapplyRules: id=%d already=%v err=%v", ruleID, already, err)
	}
	waitJob(ruleID)

	thumbID, already, err := svc.QueueRegenThumbs(ctx, true)
	if err != nil || already || thumbID <= 0 {
		t.Fatalf("QueueRegenThumbs: id=%d already=%v err=%v", thumbID, already, err)
	}
	waitJob(thumbID)

	info, err := svc.ServerInfo(ctx)
	if err != nil || info.TotalArchives != 1 {
		t.Fatalf("ServerInfo: err=%v info=%+v", err, info)
	}
}
