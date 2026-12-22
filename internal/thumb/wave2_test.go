package thumb

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/image/bmp"

	"nana/internal/archive"
)

func TestTargetDimensionsCapsTallWebtoon(t *testing.T) {
	w, h := targetDimensions(800, 40000, CoverMaxWidth)
	if h > maxWebPDimension || h > CoverMaxWidth*4 {
		t.Fatalf("targetDimensions(800, 40000, %d) = (%d, %d), exceeds height cap", CoverMaxWidth, w, h)
	}
	if w < 1 || h < 1 {
		t.Fatalf("invalid target dimensions: (%d, %d)", w, h)
	}
}

func TestManagerRejectsInvalidPublicIDAndDecodesBMP(t *testing.T) {
	tmp := t.TempDir()
	pool := archive.NewPool(4, time.Minute)
	defer pool.Close()

	tm, err := NewManager(filepath.Join(tmp, "thumbs"), 2, 32, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer tm.Close()

	ctx := context.Background()
	if _, _, err := tm.EnsureCover(ctx, "../escape", "unused.cbz", 1, false); err == nil {
		t.Fatalf("expected error for invalid publicID in EnsureCover")
	}
	if _, err := tm.EnsurePageThumb(ctx, "bad/id", "unused.cbz", 1, false); err == nil {
		t.Fatalf("expected error for invalid publicID in EnsurePageThumb")
	}

	// Build a 1-page BMP CBZ and verify decoding succeeds (no ErrUnsupportedFormat).
	cbzPath := filepath.Join(tmp, "bmp_book.cbz")
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	img.SetRGBA(0, 0, color.RGBA{40, 120, 200, 255})
	var bmpBuf bytes.Buffer
	if err := bmp.Encode(&bmpBuf, img); err != nil {
		t.Fatalf("bmp.Encode: %v", err)
	}
	f, err := os.Create(cbzPath)
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.Create("01.bmp")
	_, _ = w.Write(bmpBuf.Bytes())
	_ = zw.Close()
	_ = f.Close()

	dst, hash, err := tm.EnsureCover(ctx, "0123456789abcdef", cbzPath, 1, false)
	if err != nil {
		t.Fatalf("EnsureCover(BMP): %v", err)
	}
	if hash == "" || dst == "" {
		t.Fatalf("expected generated BMP cover, got dst=%q hash=%q", dst, hash)
	}

	// OOB page thumb request must return archive.ErrPageNotFound instead of clamping.
	if _, err := tm.EnsurePageThumb(ctx, "0123456789abcdef", cbzPath, 99, false); !errors.Is(err, archive.ErrPageNotFound) {
		t.Fatalf("EnsurePageThumb(99) err=%v, want ErrPageNotFound", err)
	}
}

func TestPrunePageCacheEvictsOldestAndSkipsActiveTmp(t *testing.T) {
	tmp := t.TempDir()
	pool := archive.NewPool(4, time.Minute)
	defer pool.Close()

	tm, err := NewManager(filepath.Join(tmp, "thumbs"), 2, 32, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer tm.Close()

	// Lower limit for deterministic eviction test.
	tm.pageCacheLimit = 100
	sub := filepath.Join(tm.pagesDir, "01")
	if err := os.MkdirAll(sub, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	oldFile := filepath.Join(sub, "0123456789abcdef_p1.webp")
	newFile := filepath.Join(sub, "0123456789abcdef_p2.webp")
	activeTmp := filepath.Join(sub, ".thumb-active.tmp")
	payload := bytes.Repeat([]byte("a"), 80)

	_ = os.WriteFile(oldFile, payload, 0o644)
	_ = os.WriteFile(newFile, payload, 0o644)
	_ = os.WriteFile(activeTmp, payload, 0o644)
	oldTime := time.Now().Add(-2 * time.Hour)
	_ = os.Chtimes(oldFile, oldTime, oldTime)

	tm.prunePageCache()

	if _, err := os.Stat(oldFile); !os.IsNotExist(err) {
		t.Fatalf("expected old page thumb to be evicted")
	}
	if _, err := os.Stat(newFile); err != nil {
		t.Fatalf("expected newer page thumb to remain: %v", err)
	}
	if _, err := os.Stat(activeTmp); err != nil {
		t.Fatalf("expected active .thumb-*.tmp to be preserved: %v", err)
	}
}
