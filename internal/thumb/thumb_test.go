package thumb

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kolesa-team/go-webp/v2/encoder"
	"github.com/kolesa-team/go-webp/v2/webp"

	"nana/internal/archive"
)

func createTestImageCBZ(t *testing.T, cbzPath string) {
	t.Helper()

	// Page 1: 1200x1600 JPEG
	img := image.NewNRGBA(image.Rect(0, 0, 1200, 1600))
	for y := 0; y < 1600; y++ {
		for x := 0; x < 1200; x++ {
			img.SetNRGBA(x, y, color.NRGBA{uint8(x % 256), uint8(y % 256), 120, 255})
		}
	}
	var jpgBuf bytes.Buffer
	if err := jpeg.Encode(&jpgBuf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}

	// Page 2: 1200x1600 WebP (tests on-the-fly Scale + DecodeInto fast path)
	var webpBuf bytes.Buffer
	opts, err := encoder.NewLossyEncoderOptions(encoder.PresetDefault, 80)
	if err != nil {
		t.Fatalf("webp opts: %v", err)
	}
	if err := webp.Encode(&webpBuf, img, opts); err != nil {
		t.Fatalf("webp encode: %v", err)
	}

	f, err := os.Create(cbzPath)
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	w1, _ := zw.Create("01.jpg")
	_, _ = w1.Write(jpgBuf.Bytes())
	w2, _ := zw.Create("02.webp")
	_, _ = w2.Write(webpBuf.Bytes())
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	_ = f.Close()
}

func TestThumbnailGenerationJPEGAndWebPScale(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "comic.cbz")
	createTestImageCBZ(t, cbzPath)

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer mgr.Close()

	ctx := context.Background()

	// Cover from Page 1 (JPEG -> WebP 400px)
	coverPath, hash, err := mgr.EnsureCover(ctx, "abcdef0123456789", cbzPath, 1, false)
	if err != nil {
		t.Fatalf("EnsureCover JPEG: %v", err)
	}
	if hash == "" {
		t.Fatalf("expected non-empty thumb hash")
	}
	coverBytes, err := os.ReadFile(coverPath)
	if err != nil || !isWebPHeader(coverBytes) {
		t.Fatalf("cover is not valid WebP: err=%v len=%d", err, len(coverBytes))
	}
	feats, err := webp.GetFeatures(bytes.NewReader(coverBytes))
	if err != nil || feats.Width != CoverMaxWidth {
		t.Fatalf("expected cover width %d, got %+v (err=%v)", CoverMaxWidth, feats, err)
	}

	// Page thumb from Page 2 (WebP -> on-the-fly scaled WebP 240px)
	pageThumbPath, err := mgr.EnsurePageThumb(ctx, "abcdef0123456789", cbzPath, 2, false)
	if err != nil {
		t.Fatalf("EnsurePageThumb WebP: %v", err)
	}
	pBytes, err := os.ReadFile(pageThumbPath)
	if err != nil || !isWebPHeader(pBytes) {
		t.Fatalf("page thumb is not valid WebP: err=%v", err)
	}
	pFeats, err := webp.GetFeatures(bytes.NewReader(pBytes))
	if err != nil || pFeats.Width != PageMaxWidth {
		t.Fatalf("expected page thumb width %d, got %+v (err=%v)", PageMaxWidth, pFeats, err)
	}
}

func TestPageThumbChtimesThrottledAndWorkerBufCaps(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "comic.cbz")
	createTestImageCBZ(t, cbzPath)

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer mgr.Close()
	ctx := context.Background()

	p, err := mgr.EnsurePageThumb(ctx, "abcdef0123456789", cbzPath, 1, false)
	if err != nil {
		t.Fatalf("EnsurePageThumb: %v", err)
	}
	recent := time.Now().Add(-5 * time.Minute).Truncate(time.Second)
	if err := os.Chtimes(p, recent, recent); err != nil {
		t.Fatalf("Chtimes recent: %v", err)
	}
	if _, err := mgr.EnsurePageThumb(ctx, "abcdef0123456789", cbzPath, 1, false); err != nil {
		t.Fatalf("EnsurePageThumb hit recent: %v", err)
	}
	st1, _ := os.Stat(p)
	if !st1.ModTime().Equal(recent) {
		t.Fatalf("expected recent mtime untouched, got %v want %v", st1.ModTime(), recent)
	}

	old := time.Now().Add(-2 * time.Hour).Truncate(time.Second)
	if err := os.Chtimes(p, old, old); err != nil {
		t.Fatalf("Chtimes old: %v", err)
	}
	if _, err := mgr.EnsurePageThumb(ctx, "abcdef0123456789", cbzPath, 1, false); err != nil {
		t.Fatalf("EnsurePageThumb hit old: %v", err)
	}
	st2, _ := os.Stat(p)
	if !st2.ModTime().After(old) {
		t.Fatalf("expected stale mtime updated, got %v <= %v", st2.ModTime(), old)
	}

	// Verify oversized workerBuf fields are released upon putWorkerBuf.
	wb := &workerBuf{
		src:   make([]byte, 0, maxPooledSrcBytes+1024),
		thumb: image.NewNRGBA(image.Rect(0, 0, 400, 3000)), // 4.8MB > 4MB cap
	}
	wb.out.Grow(maxPooledOutBytes + 1024)
	mgr.putWorkerBuf(wb)
	if wb.src != nil || wb.thumb != nil || wb.out.Cap() > maxPooledOutBytes {
		t.Fatalf("oversized buffers not released: src=%v thumb=%v outCap=%d", wb.src != nil, wb.thumb != nil, wb.out.Cap())
	}
}

func TestDownscaleImageAllTypesAndZeroAlloc(t *testing.T) {
	dst := image.NewNRGBA(image.Rect(0, 0, 100, 100))

	// 1. YCbCr 4:2:0 solid color
	ycbcr420 := image.NewYCbCr(image.Rect(0, 0, 400, 400), image.YCbCrSubsampleRatio420)
	cy, ccb, ccr := color.RGBToYCbCr(180, 90, 40)
	for i := range ycbcr420.Y {
		ycbcr420.Y[i] = cy
	}
	for i := range ycbcr420.Cb {
		ycbcr420.Cb[i] = ccb
		ycbcr420.Cr[i] = ccr
	}
	downscaleImage(dst, ycbcr420)
	got := dst.NRGBAAt(50, 50)
	wantR, wantG, wantB := color.YCbCrToRGB(cy, ccb, ccr)
	if got.R != wantR || got.G != wantG || got.B != wantB || got.A != 255 {
		t.Fatalf("YCbCr420 pixel mismatch: got=%v want=(%d,%d,%d,255)", got, wantR, wantG, wantB)
	}
	if allocs := testing.AllocsPerRun(5, func() { downscaleImage(dst, ycbcr420) }); allocs != 0 {
		t.Fatalf("expected 0 allocs for YCbCr420 downscale, got %.1f", allocs)
	}

	// 2. YCbCr 4:4:4 generic path
	ycbcr444 := image.NewYCbCr(image.Rect(0, 0, 400, 400), image.YCbCrSubsampleRatio444)
	for i := range ycbcr444.Y {
		ycbcr444.Y[i] = cy
		ycbcr444.Cb[i] = ccb
		ycbcr444.Cr[i] = ccr
	}
	downscaleImage(dst, ycbcr444)
	if got := dst.NRGBAAt(10, 10); got.R != wantR || got.G != wantG || got.B != wantB || got.A != 255 {
		t.Fatalf("YCbCr444 pixel mismatch: got=%v", got)
	}

	// 3. NRGBA
	nrgba := image.NewNRGBA(image.Rect(0, 0, 400, 400))
	for y := 0; y < 400; y++ {
		for x := 0; x < 400; x++ {
			nrgba.SetNRGBA(x, y, color.NRGBA{R: 50, G: 120, B: 200, A: 180})
		}
	}
	downscaleImage(dst, nrgba)
	if got := dst.NRGBAAt(25, 25); got != (color.NRGBA{R: 50, G: 120, B: 200, A: 180}) {
		t.Fatalf("NRGBA pixel mismatch: got=%v", got)
	}
	if allocs := testing.AllocsPerRun(5, func() { downscaleImage(dst, nrgba) }); allocs != 0 {
		t.Fatalf("expected 0 allocs for NRGBA downscale, got %.1f", allocs)
	}

	// 4. Premultiplied RGBA (translucent: alpha=128, R=64 -> un-premultiplied R~127)
	rgba := image.NewRGBA(image.Rect(0, 0, 400, 400))
	for y := 0; y < 400; y++ {
		for x := 0; x < 400; x++ {
			rgba.SetRGBA(x, y, color.RGBA{R: 64, G: 32, B: 16, A: 128})
		}
	}
	downscaleImage(dst, rgba)
	gotRGBA := dst.NRGBAAt(50, 50)
	if gotRGBA.A != 128 || gotRGBA.R < 126 || gotRGBA.R > 128 {
		t.Fatalf("RGBA un-premultiply mismatch: got=%v", gotRGBA)
	}
	if allocs := testing.AllocsPerRun(5, func() { downscaleImage(dst, rgba) }); allocs != 0 {
		t.Fatalf("expected 0 allocs for RGBA downscale, got %.1f", allocs)
	}

	// 5. Gray
	gray := image.NewGray(image.Rect(0, 0, 400, 400))
	for i := range gray.Pix {
		gray.Pix[i] = 142
	}
	downscaleImage(dst, gray)
	if got := dst.NRGBAAt(50, 50); got != (color.NRGBA{R: 142, G: 142, B: 142, A: 255}) {
		t.Fatalf("Gray pixel mismatch: got=%v", got)
	}
	if allocs := testing.AllocsPerRun(5, func() { downscaleImage(dst, gray) }); allocs != 0 {
		t.Fatalf("expected 0 allocs for Gray downscale, got %.1f", allocs)
	}

	// 6. Mild <2x downscale (ApproxBiLinear path)
	mild := image.NewNRGBA(image.Rect(0, 0, 150, 150))
	for y := 0; y < 150; y++ {
		for x := 0; x < 150; x++ {
			mild.SetNRGBA(x, y, color.NRGBA{R: 10, G: 20, B: 30, A: 255})
		}
	}
	downscaleImage(dst, mild)
	if got := dst.NRGBAAt(50, 50); got != (color.NRGBA{R: 10, G: 20, B: 30, A: 255}) {
		t.Fatalf("mild downscale mismatch: got=%v", got)
	}
}

func TestIdleMemoryReleaseDebounceAndClose(t *testing.T) {
	dir := t.TempDir()
	pool := archive.NewPool(4, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	var calls atomic.Int32
	mgr.idleFreeDelay = 40 * time.Millisecond
	mgr.freeOSMemFn = func() { calls.Add(1) }

	// Below threshold -> should not schedule free.
	mgr.beginGen()
	mgr.endGen(idleFreeThreshold / 2)
	time.Sleep(80 * time.Millisecond)
	if calls.Load() != 0 {
		t.Fatalf("expected 0 frees below threshold, got %d", calls.Load())
	}

	// Crossing threshold -> should fire exactly once after debounce window.
	mgr.beginGen()
	mgr.endGen(idleFreeThreshold)
	time.Sleep(100 * time.Millisecond)
	if calls.Load() != 1 {
		t.Fatalf("expected 1 debounced free, got %d", calls.Load())
	}

	// Explicit ReleaseMemory cancels pending timer and fires immediately.
	mgr.beginGen()
	mgr.endGen(idleFreeThreshold)
	mgr.ReleaseMemory()
	time.Sleep(80 * time.Millisecond)
	if calls.Load() != 2 {
		t.Fatalf("expected 2 total frees after ReleaseMemory (timer cancelled), got %d", calls.Load())
	}

	// Close prevents future timers from firing.
	mgr.beginGen()
	mgr.endGen(idleFreeThreshold)
	mgr.Close()
	time.Sleep(80 * time.Millisecond)
	if calls.Load() != 2 {
		t.Fatalf("expected Close to cancel pending free timer, got %d", calls.Load())
	}
}

func TestSingleflightCallerCancelDoesNotPoisonWaiters(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "comic.cbz")
	createTestImageCBZ(t, cbzPath)

	pool := archive.NewPool(4, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 1, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer mgr.Close()

	// Already-canceled context must fail fast without doing work.
	preCanceled, preCancel := context.WithCancel(context.Background())
	preCancel()
	if _, _, err := mgr.EnsureCover(preCanceled, "deadbeef00000001", cbzPath, 1, false); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled for pre-canceled ctx, got %v", err)
	}

	// Hold the single worker slot so caller 1 and caller 2 coalesce on singleflight.
	mgr.sem <- struct{}{}

	ctx1, cancel1 := context.WithCancel(context.Background())
	defer cancel1()
	ctx2 := context.Background()

	var wg sync.WaitGroup
	var err1, err2 error
	var path2 string

	wg.Add(2)
	go func() {
		defer wg.Done()
		_, _, err1 = mgr.EnsureCover(ctx1, "abcdef0000000001", cbzPath, 1, false)
	}()
	time.Sleep(20 * time.Millisecond)
	go func() {
		defer wg.Done()
		path2, _, err2 = mgr.EnsureCover(ctx2, "abcdef0000000001", cbzPath, 1, false)
	}()
	time.Sleep(20 * time.Millisecond)

	// Cancel caller 1 before releasing worker slot: caller 2 must NOT be poisoned.
	cancel1()
	<-mgr.sem
	wg.Wait()

	if err1 != nil {
		t.Fatalf("caller 1 error: %v", err1)
	}
	if err2 != nil || path2 == "" {
		t.Fatalf("caller 2 was poisoned by caller 1 cancel: path=%q err=%v", path2, err2)
	}
	if !mgr.CoverExists("abcdef0000000001") {
		t.Fatalf("expected generated cover to exist on disk")
	}
}

func TestConcurrentThumbnailsReleaseAndClose(t *testing.T) {
	dir := t.TempDir()
	cbzPaths := make([]string, 3)
	for i := range cbzPaths {
		p := filepath.Join(dir, fmt.Sprintf("c%d.cbz", i))
		createTestImageCBZ(t, p)
		cbzPaths[i] = p
	}

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	mgr.idleFreeDelay = 20 * time.Millisecond
	mgr.freeOSMemFn = func() {}

	ctx := context.Background()
	var wg sync.WaitGroup
	for g := 0; g < 12; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			pubID := fmt.Sprintf("pub%013d", id%len(cbzPaths))
			cbz := cbzPaths[id%len(cbzPaths)]
			if _, _, err := mgr.EnsureCover(ctx, pubID, cbz, 1, false); err != nil {
				t.Errorf("EnsureCover: %v", err)
			}
			if _, err := mgr.EnsurePageThumb(ctx, pubID, cbz, (id%2)+1, false); err != nil {
				t.Errorf("EnsurePageThumb: %v", err)
			}
			if id%4 == 0 {
				mgr.ReleaseMemory()
			}
		}(g)
	}
	wg.Wait()
	mgr.Close()
}

func TestStorageStatsClearPageCacheAndPruneOrphans(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "sample.cbz")
	createTestImageCBZ(t, cbzPath)

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer mgr.Close()

	ctx := context.Background()
	activeID := "aaaa000000000001"
	missingCoverID := "bbbb000000000002"
	orphanID := "cccc000000000003"

	if _, _, err := mgr.EnsureCover(ctx, activeID, cbzPath, 1, false); err != nil {
		t.Fatalf("EnsureCover active: %v", err)
	}
	if _, err := mgr.EnsurePageThumb(ctx, activeID, cbzPath, 1, false); err != nil {
		t.Fatalf("EnsurePageThumb active: %v", err)
	}
	if _, _, err := mgr.EnsureCover(ctx, orphanID, cbzPath, 1, false); err != nil {
		t.Fatalf("EnsureCover orphan: %v", err)
	}
	if _, err := mgr.EnsurePageThumb(ctx, orphanID, cbzPath, 2, false); err != nil {
		t.Fatalf("EnsurePageThumb orphan: %v", err)
	}

	activeSet := map[string]struct{}{
		activeID:       {},
		missingCoverID: {},
	}
	knownSet := map[string]struct{}{
		activeID:       {},
		missingCoverID: {},
	}

	st := mgr.StorageStats(activeSet, knownSet)
	if st.CoversCount != 2 || st.MissingCoversCount != 1 || st.PageCacheCount != 2 || st.OrphanCount != 2 {
		t.Fatalf("unexpected initial StorageStats: %+v", st)
	}
	if st.CoversBytes <= 0 || st.PageCacheBytes <= 0 || st.OrphanBytes <= 0 {
		t.Fatalf("expected positive byte counts: %+v", st)
	}

	// Prune orphans: removes orphan cover + orphan page thumb, preserves active thumbs.
	removed, freed, err := mgr.PruneOrphanThumbs(knownSet)
	if err != nil {
		t.Fatalf("PruneOrphanThumbs: %v", err)
	}
	if removed != 2 || freed <= 0 {
		t.Fatalf("PruneOrphanThumbs removed=%d freed=%d", removed, freed)
	}
	if !mgr.CoverExists(activeID) {
		t.Fatalf("active cover should remain after orphan prune")
	}
	if mgr.CoverExists(orphanID) {
		t.Fatalf("orphan cover should be removed")
	}

	// Clear page cache: removes remaining active page thumb while preserving cover.
	removedPages, freedPages, err := mgr.ClearPageCache()
	if err != nil {
		t.Fatalf("ClearPageCache: %v", err)
	}
	if removedPages != 1 || freedPages <= 0 {
		t.Fatalf("ClearPageCache removed=%d freed=%d", removedPages, freedPages)
	}
	stAfter := mgr.StorageStats(activeSet, knownSet)
	if stAfter.CoversCount != 1 || stAfter.PageCacheCount != 0 || stAfter.OrphanCount != 0 {
		t.Fatalf("unexpected StorageStats after cleanup: %+v", stAfter)
	}
}

func TestRemoveArchiveThumbsRejectsUnsafePublicID(t *testing.T) {
	dir := t.TempDir()
	pool := archive.NewPool(2, time.Minute)
	defer pool.Close()
	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 1, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer mgr.Close()

	const id = "abcdef0123456789"
	cover := mgr.CoverPath(id)
	page := mgr.PageThumbPath(id, 3)
	for _, p := range []string{cover, page} {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatalf("mkdir for %s: %v", p, err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatalf("write %s: %v", p, err)
		}
	}
	victim := filepath.Join(dir, "victim.webp")
	if err := os.WriteFile(victim, []byte("x"), 0o644); err != nil {
		t.Fatalf("write victim: %v", err)
	}

	// Traversal, shard-escape, and glob-metacharacter IDs must delete nothing.
	for _, bad := range []string{"../../victim", "..", "*", "ab/cd"} {
		mgr.RemoveArchiveThumbs(bad)
	}
	for _, p := range []string{victim, cover, page} {
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("unsafe public ID removed %s: %v", p, err)
		}
	}

	mgr.RemoveArchiveThumbs(id)
	for _, p := range []string{cover, page} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("expected %s removed, stat err=%v", p, err)
		}
	}
	if _, err := os.Stat(victim); err != nil {
		t.Fatalf("victim file must survive valid removal: %v", err)
	}
}

func BenchmarkDownscaleAndEncodeWebP(b *testing.B) {
	ycbcr := image.NewYCbCr(image.Rect(0, 0, 1600, 2400), image.YCbCrSubsampleRatio420)
	for i := range ycbcr.Y {
		ycbcr.Y[i] = uint8(i % 256)
	}
	for i := range ycbcr.Cb {
		ycbcr.Cb[i] = 128
		ycbcr.Cr[i] = 128
	}
	dst := image.NewNRGBA(image.Rect(0, 0, CoverMaxWidth, 600))

	b.Run("DownscaleYCbCr420_1600x2400_to_400x600", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			downscaleImage(dst, ycbcr)
		}
	})

	downscaleImage(dst, ycbcr)
	var out bytes.Buffer
	out.Grow(64 * 1024)
	ctx := context.Background()

	b.Run("EncodeWebP_400x600_Method2_LowMem", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			out.Reset()
			if err := encodeWebP(ctx, &out, dst, CoverQuality); err != nil {
				b.Fatalf("encodeWebP: %v", err)
			}
		}
	})
}

func makeStaticWebPForTest(t *testing.T, w, h int, lossless, withAlpha bool) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			a := uint8(255)
			if withAlpha && x < w/2 {
				a = 128
			}
			img.SetNRGBA(x, y, color.NRGBA{R: uint8((x * 3) % 256), G: uint8((y * 5) % 256), B: 180, A: a})
		}
	}
	var (
		opts *encoder.Options
		err  error
	)
	if lossless {
		opts, err = encoder.NewLosslessEncoderOptions(encoder.PresetDefault, 4)
	} else {
		opts, err = encoder.NewLossyEncoderOptions(encoder.PresetDefault, 80)
	}
	if err != nil {
		t.Fatalf("webp opts: %v", err)
	}
	var buf bytes.Buffer
	if err := webp.Encode(&buf, img, opts); err != nil {
		t.Fatalf("webp encode: %v", err)
	}
	return buf.Bytes()
}

func extractRawChunksForTest(t *testing.T, staticWebP []byte) (alphChunk, imgChunk []byte) {
	t.Helper()
	if !isWebPHeader(staticWebP) {
		t.Fatalf("invalid static webp fixture")
	}
	cur := staticWebP[12:]
	for len(cur) > 0 {
		cc, _, raw, rest, ok := nextRIFFChunk(cur)
		if !ok {
			t.Fatalf("invalid chunk in fixture")
		}
		cur = rest
		switch cc {
		case "ALPH":
			alphChunk = raw
		case "VP8 ", "VP8L":
			imgChunk = raw
		}
	}
	if len(imgChunk) == 0 {
		t.Fatalf("missing image chunk in fixture")
	}
	return alphChunk, imgChunk
}

func buildAnimatedWebPFixture(t *testing.T, canvasW, canvasH, frameX, frameY, frameW, frameH int, frames [][]byte, bg color.NRGBA) []byte {
	t.Helper()
	var body bytes.Buffer

	// VP8X (10 bytes payload)
	var vp8x [10]byte
	vp8x[0] = 0x02 // ANIMATION_FLAG
	writeU24LE(vp8x[4:7], canvasW-1)
	writeU24LE(vp8x[7:10], canvasH-1)
	body.WriteString("VP8X")
	_ = binary.Write(&body, binary.LittleEndian, uint32(10))
	body.Write(vp8x[:])

	// ANIM (6 bytes payload: BGRA + loop count)
	body.WriteString("ANIM")
	_ = binary.Write(&body, binary.LittleEndian, uint32(6))
	body.Write([]byte{bg.B, bg.G, bg.R, bg.A, 0, 0})

	for _, fr := range frames {
		alph, img := extractRawChunksForTest(t, fr)
		var anmfPayload bytes.Buffer
		var hdr [16]byte
		writeU24LE(hdr[0:3], frameX/2)
		writeU24LE(hdr[3:6], frameY/2)
		writeU24LE(hdr[6:9], frameW-1)
		writeU24LE(hdr[9:12], frameH-1)
		writeU24LE(hdr[12:15], 100)
		anmfPayload.Write(hdr[:])
		if len(alph) > 0 {
			anmfPayload.Write(alph)
			if len(alph)&1 == 1 {
				anmfPayload.WriteByte(0)
			}
		}
		anmfPayload.Write(img)
		if len(img)&1 == 1 {
			anmfPayload.WriteByte(0)
		}

		body.WriteString("ANMF")
		_ = binary.Write(&body, binary.LittleEndian, uint32(anmfPayload.Len()))
		body.Write(anmfPayload.Bytes())
		if anmfPayload.Len()&1 == 1 {
			body.WriteByte(0)
		}
	}

	var out bytes.Buffer
	out.WriteString("RIFF")
	_ = binary.Write(&out, binary.LittleEndian, uint32(4+body.Len()))
	out.WriteString("WEBP")
	out.Write(body.Bytes())
	return out.Bytes()
}

func TestAnimatedWebPFirstFrameThumbnails(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "anim.cbz")

	// Page 1: Full-size animated lossy VP8
	animVP8 := buildAnimatedWebPFixture(t, 800, 1200, 0, 0, 800, 1200, [][]byte{
		makeStaticWebPForTest(t, 800, 1200, false, false),
		makeStaticWebPForTest(t, 800, 1200, false, false),
	}, color.NRGBA{0, 0, 0, 255})

	// Page 2: Full-size animated lossless VP8L
	animVP8L := buildAnimatedWebPFixture(t, 600, 900, 0, 0, 600, 900, [][]byte{
		makeStaticWebPForTest(t, 600, 900, true, true),
	}, color.NRGBA{0, 0, 0, 0})

	// Page 3: Full-size animated lossy VP8 + ALPH
	animAlpha := buildAnimatedWebPFixture(t, 600, 900, 0, 0, 600, 900, [][]byte{
		makeStaticWebPForTest(t, 600, 900, false, true),
	}, color.NRGBA{0, 0, 0, 0})

	// Page 4: Partial offset frame on 800x1200 canvas (BGRA background check)
	animPartial := buildAnimatedWebPFixture(t, 800, 1200, 100, 200, 400, 500, [][]byte{
		makeStaticWebPForTest(t, 400, 500, false, false),
	}, color.NRGBA{R: 255, G: 0, B: 0, A: 255})

	// Page 5: Misflagged VP8X(0x02) without ANMF (top-level VP8 chunk)
	staticForMisflag := makeStaticWebPForTest(t, 500, 750, false, false)
	_, rawImg := extractRawChunksForTest(t, staticForMisflag)
	var misflagBody bytes.Buffer
	var vp8x [10]byte
	vp8x[0] = 0x02 // animation flag set erroneously
	writeU24LE(vp8x[4:7], 500-1)
	writeU24LE(vp8x[7:10], 750-1)
	misflagBody.WriteString("VP8X")
	_ = binary.Write(&misflagBody, binary.LittleEndian, uint32(10))
	misflagBody.Write(vp8x[:])
	misflagBody.Write(rawImg)
	if len(rawImg)&1 == 1 {
		misflagBody.WriteByte(0)
	}
	var misflagged bytes.Buffer
	misflagged.WriteString("RIFF")
	_ = binary.Write(&misflagged, binary.LittleEndian, uint32(4+misflagBody.Len()))
	misflagged.WriteString("WEBP")
	misflagged.Write(misflagBody.Bytes())

	// Page 6: Corrupt WebP data
	corruptWebP := []byte("RIFF\x10\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00")

	f, err := os.Create(cbzPath)
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	entries := []struct {
		name string
		data []byte
	}{
		{"01_anim_vp8.webp", animVP8},
		{"02_anim_vp8l.webp", animVP8L},
		{"03_anim_alpha.webp", animAlpha},
		{"04_anim_partial.webp", animPartial},
		{"05_misflagged.webp", misflagged.Bytes()},
		{"06_corrupt.webp", corruptWebP},
	}
	for _, e := range entries {
		w, _ := zw.Create(e.name)
		_, _ = w.Write(e.data)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	_ = f.Close()

	pool := archive.NewPool(8, time.Minute)
	defer pool.Close()

	mgr, err := NewManager(filepath.Join(dir, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	defer mgr.Close()
	ctx := context.Background()

	// Cover from Page 1 (animated VP8)
	coverPath, hash, err := mgr.EnsureCover(ctx, "animcover0000001", cbzPath, 1, false)
	if err != nil || hash == "" {
		t.Fatalf("EnsureCover animated VP8: err=%v hash=%q", err, hash)
	}
	cBytes, err := os.ReadFile(coverPath)
	if err != nil {
		t.Fatalf("read cover: %v", err)
	}
	cFeats, err := webp.GetFeatures(bytes.NewReader(cBytes))
	if err != nil || cFeats.Width != CoverMaxWidth || cFeats.Height != 600 || cFeats.HasAnimation {
		t.Fatalf("unexpected cover features: %+v err=%v", cFeats, err)
	}

	// Page thumbs for Pages 2, 3, 4, 5
	for _, tc := range []struct {
		page  int
		wantH int
	}{
		{2, 360},
		{3, 360},
		{4, 360},
		{5, 360},
	} {
		pPath, err := mgr.EnsurePageThumb(ctx, "animcover0000001", cbzPath, tc.page, false)
		if err != nil {
			t.Fatalf("EnsurePageThumb(%d): %v", tc.page, err)
		}
		pBytes, err := os.ReadFile(pPath)
		if err != nil {
			t.Fatalf("read page thumb(%d): %v", tc.page, err)
		}
		pFeats, err := webp.GetFeatures(bytes.NewReader(pBytes))
		if err != nil || pFeats.Width != PageMaxWidth || pFeats.Height != tc.wantH || pFeats.HasAnimation {
			t.Fatalf("page %d unexpected features: %+v err=%v", tc.page, pFeats, err)
		}
	}

	// Verify Page 4 composited red background at top-left (0,0)
	p4Path := mgr.PageThumbPath("animcover0000001", 4)
	p4Bytes, _ := os.ReadFile(p4Path)
	p4Img, err := webp.Decode(bytes.NewReader(p4Bytes), nil)
	if err != nil {
		t.Fatalf("decode page 4 thumb: %v", err)
	}
	r, g, b, _ := p4Img.At(0, 0).RGBA()
	if r>>8 < 200 || g>>8 > 50 || b>>8 > 50 {
		t.Fatalf("expected red background at (0,0), got rgb=(%d,%d,%d)", r>>8, g>>8, b>>8)
	}

	// Page 6: corrupt WebP should fail with ErrUnsupportedFormat + page and entry path context
	_, err = mgr.EnsurePageThumb(ctx, "animcover0000001", cbzPath, 6, false)
	if !errors.Is(err, ErrUnsupportedFormat) {
		t.Fatalf("expected ErrUnsupportedFormat for corrupt webp, got %v", err)
	}
	if !strings.Contains(err.Error(), "page 6 (06_corrupt.webp)") {
		t.Fatalf("expected page and entry path in error, got %q", err.Error())
	}

	// Malformed/truncated RIFF inputs must never panic
	for _, bad := range [][]byte{
		nil,
		[]byte("RIFF"),
		[]byte("RIFF\xff\xff\xff\xffWEBPVP8X\xff\x00\x00\x00"),
		[]byte("RIFF\x20\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00ANMF\xff\xff\xff\xff"),
	} {
		if _, ok := extractWebPFirstFrame(bad); ok {
			t.Fatalf("expected malformed input to return ok=false")
		}
	}
}
