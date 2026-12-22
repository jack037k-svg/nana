package scanner

import (
	"archive/zip"
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"

	"nana/internal/archive"
	"nana/internal/metadata"
	"nana/internal/store"
	"nana/internal/thumb"
)

func writeTinyCBZ(t *testing.T, dst string) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	img.SetRGBA(0, 0, color.RGBA{10, 20, 30, 255})
	var jpg bytes.Buffer
	_ = jpeg.Encode(&jpg, img, nil)
	f, err := os.Create(dst)
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.Create("01.jpg")
	_, _ = w.Write(jpg.Bytes())
	_ = zw.Close()
	_ = f.Close()
}

func TestWatcherTriggersScanAndIgnoresDotfiles(t *testing.T) {
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	if err := os.MkdirAll(contentDir, 0o755); err != nil {
		t.Fatalf("mkdir content: %v", err)
	}

	st, err := store.Open(store.Options{DBPath: filepath.Join(tmp, "nana.db"), MaxMemoryMB: 32, ReaderConns: 2})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()
	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 32, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	defer tm.Close()
	ext, err := metadata.NewExtractor(metadata.DefaultRulesConfig())
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}

	sc := New(Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		WatchFS:    true,
		Workers:    2,
	})
	defer sc.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sc.StartBackground(ctx)

	// Allow watcher to attach.
	time.Sleep(150 * time.Millisecond)

	// Hidden dotfile must remain ignored.
	writeTinyCBZ(t, filepath.Join(contentDir, ".upload-temp.tmp"))
	// Real CBZ must be discovered and indexed automatically.
	writeTinyCBZ(t, filepath.Join(contentDir, "Live Watch Book.cbz"))

	deadline := time.Now().Add(6 * time.Second)
	for {
		sum, err := st.GetLibrarySummary(ctx)
		if err != nil {
			t.Fatalf("GetLibrarySummary: %v", err)
		}
		if sum.ActiveArchives == 1 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("watcher did not index new CBZ in time; activeArchives=%d", sum.ActiveArchives)
		}
		time.Sleep(100 * time.Millisecond)
	}
}
