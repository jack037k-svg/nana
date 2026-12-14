package archive

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"golang.org/x/text/encoding/japanese"
)

func makeSampleJPEG(t *testing.T, w, h int, c color.RGBA) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}
	return buf.Bytes()
}

func writeTestCBZ(t *testing.T, path string, entries map[string][]byte, rawNames map[string][]byte) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	for name, data := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatalf("zip write: %v", err)
		}
	}
	for rawName, data := range rawNames {
		hdr := &zip.FileHeader{
			Name:   rawName,
			Method: zip.Store,
			Flags:  0, // No UTF-8 bit (Shift-JIS legacy Windows ZIP simulation)
		}
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			t.Fatalf("zip create header: %v", err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatalf("zip write raw: %v", err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("file close: %v", err)
	}
}

func TestPoolNaturalSortShiftJISAndFingerprint(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "sample.cbz")

	img1 := makeSampleJPEG(t, 64, 64, color.RGBA{255, 0, 0, 255})
	img2 := makeSampleJPEG(t, 64, 64, color.RGBA{0, 255, 0, 255})
	img10 := makeSampleJPEG(t, 64, 64, color.RGBA{0, 0, 255, 255})

	sjisName, err := japanese.ShiftJIS.NewEncoder().String("表紙_00.jpg")
	if err != nil {
		t.Fatalf("sjis encode: %v", err)
	}

	writeTestCBZ(t, cbzPath, map[string][]byte{
		"page10.jpg":        img10,
		"page2.jpg":         img2,
		"page1.jpg":         img1,
		"__MACOSX/._p1.jpg": []byte("junk"),
		"notes.txt":         []byte("ignore me"),
	}, map[string][]byte{
		sjisName: img1,
	})

	fp1, sz1, _, err := ComputeFingerprint(cbzPath)
	if err != nil || len(fp1) != 16 || sz1 <= 0 {
		t.Fatalf("ComputeFingerprint failed: err=%v len=%d sz=%d", err, len(fp1), sz1)
	}
	arcID, err := ComputeLegacyLRRArcID(cbzPath)
	if err != nil || len(arcID) != 40 {
		t.Fatalf("ComputeLegacyLRRArcID failed: err=%v id=%q", err, arcID)
	}

	pool := NewPool(8, time.Minute)
	defer pool.Close()

	pages, err := pool.ListPages(cbzPath)
	if err != nil {
		t.Fatalf("ListPages: %v", err)
	}
	if len(pages) != 4 {
		t.Fatalf("expected 4 image pages, got %d: %+v", len(pages), pages)
	}
	// Natural sort: page1.jpg, page2.jpg, page10.jpg, 表紙_00.jpg
	if pages[0].Path != "page1.jpg" || pages[1].Path != "page2.jpg" || pages[2].Path != "page10.jpg" || pages[3].Path != "表紙_00.jpg" {
		t.Fatalf("unexpected page order: %q, %q, %q, %q", pages[0].Path, pages[1].Path, pages[2].Path, pages[3].Path)
	}

	// Verify Shift-JIS page can be opened via its decoded UTF-8 path.
	stream, err := pool.OpenPage(cbzPath, "表紙_00.jpg")
	if err != nil {
		t.Fatalf("OpenPage Shift-JIS: %v", err)
	}
	_ = stream.Close()

	// Verify InspectCBZ matches ComputeFingerprint and CountPages.
	info, err := InspectCBZ(cbzPath)
	if err != nil {
		t.Fatalf("InspectCBZ: %v", err)
	}
	if !bytes.Equal(info.Fingerprint, fp1) || info.FileSize != sz1 || info.PageCount != 4 {
		t.Fatalf("InspectCBZ mismatch: info=%+v wantFp=%x wantSz=%d", info, fp1, sz1)
	}
}

func TestReadPageByIndexReusesBuffer(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "reuse.cbz")
	img1 := makeSampleJPEG(t, 128, 128, color.RGBA{10, 20, 30, 255})
	writeTestCBZ(t, cbzPath, map[string][]byte{"01.jpg": img1}, nil)

	pool := NewPool(8, time.Minute)
	defer pool.Close()

	buf := make([]byte, 0, len(img1)+1024)
	raw, _, err := pool.ReadPageByIndex(cbzPath, 1, buf)
	if err != nil {
		t.Fatalf("ReadPageByIndex: %v", err)
	}
	if !bytes.Equal(raw, img1) {
		t.Fatalf("data mismatch: got %d bytes, want %d", len(raw), len(img1))
	}
	// Verify backing array pointer matches pre-allocated buf.
	bufFull := buf[:1]
	if &raw[0] != &bufFull[0] {
		t.Fatalf("ReadPageByIndex did not reuse provided dst buffer")
	}
}

func TestPoolEvictIdleSkipsPinned(t *testing.T) {
	dir := t.TempDir()
	img := makeSampleJPEG(t, 32, 32, color.RGBA{1, 2, 3, 255})
	cbz1 := filepath.Join(dir, "a.cbz")
	cbz2 := filepath.Join(dir, "b.cbz")
	writeTestCBZ(t, cbz1, map[string][]byte{"01.jpg": img}, nil)
	writeTestCBZ(t, cbz2, map[string][]byte{"01.jpg": img}, nil)

	pool := NewPool(8, 20*time.Millisecond)
	defer pool.Close()

	// Pin cbz1 (oldest in LRU) and release cbz2 (newer in LRU).
	s1, err := pool.OpenPage(cbz1, "01.jpg")
	if err != nil {
		t.Fatalf("OpenPage cbz1: %v", err)
	}
	if _, err := pool.ListPages(cbz2); err != nil {
		t.Fatalf("ListPages cbz2: %v", err)
	}

	time.Sleep(35 * time.Millisecond)

	// EvictIdle should skip pinned cbz1 and still evict expired unreferenced cbz2.
	if evicted := pool.EvictIdle(); evicted != 1 {
		t.Fatalf("expected 1 evicted idle handle, got %d", evicted)
	}
	_ = s1.Close()

	// Now cbz1 is unreferenced and expired too.
	if evicted := pool.EvictIdle(); evicted != 1 {
		t.Fatalf("expected 1 evicted after release, got %d", evicted)
	}
}

func TestPoolConcurrentStressAndClose(t *testing.T) {
	dir := t.TempDir()
	img := makeSampleJPEG(t, 48, 48, color.RGBA{90, 140, 210, 255})
	paths := make([]string, 6)
	for i := range paths {
		p := filepath.Join(dir, fmt.Sprintf("book_%02d.cbz", i))
		writeTestCBZ(t, p, map[string][]byte{"01.jpg": img, "02.jpg": img}, nil)
		paths[i] = p
	}

	pool := NewPool(4, 10*time.Millisecond)
	var wg sync.WaitGroup
	for g := 0; g < 16; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			buf := make([]byte, 0, len(img)+256)
			for iter := 0; iter < 30; iter++ {
				p := paths[(id+iter)%len(paths)]
				switch iter % 5 {
				case 0:
					if pages, err := pool.ListPages(p); err != nil && !errors.Is(err, ErrPoolClosed) {
						t.Errorf("ListPages: %v", err)
					} else if err == nil && len(pages) != 2 {
						t.Errorf("ListPages len=%d want 2", len(pages))
					}
				case 1:
					s, err := pool.OpenPage(p, "01.jpg")
					if err != nil {
						if !errors.Is(err, ErrPoolClosed) {
							t.Errorf("OpenPage: %v", err)
						}
						continue
					}
					data, rerr := io.ReadAll(s)
					// Double close must be race-free and idempotent.
					_ = s.Close()
					_ = s.Close()
					if rerr != nil || !bytes.Equal(data, img) {
						t.Errorf("OpenPage read mismatch: err=%v len=%d", rerr, len(data))
					}
				case 2:
					raw, _, err := pool.ReadPageByIndex(p, 2, buf)
					if err != nil {
						if !errors.Is(err, ErrPoolClosed) {
							t.Errorf("ReadPageByIndex: %v", err)
						}
						continue
					}
					if !bytes.Equal(raw, img) {
						t.Errorf("ReadPageByIndex mismatch len=%d", len(raw))
					}
					buf = raw[:0]
				case 3:
					pool.Invalidate(p)
				case 4:
					pool.EvictIdle()
				}
			}
		}(g)
	}

	time.Sleep(15 * time.Millisecond)
	pool.Close()
	wg.Wait()

	// After Close and all streams released, no cached entries may remain.
	pool.mu.Lock()
	remaining := len(pool.items)
	pool.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected 0 cached handles after Close, got %d", remaining)
	}
	if _, err := pool.ListPages(paths[0]); !errors.Is(err, ErrPoolClosed) {
		t.Fatalf("expected ErrPoolClosed after Close, got %v", err)
	}
}

func BenchmarkReadPageByIndex(b *testing.B) {
	dir := b.TempDir()
	cbzPath := filepath.Join(dir, "bench.cbz")
	// 512x512 noisy-ish JPEG (~50-80KB)
	img := image.NewRGBA(image.Rect(0, 0, 512, 512))
	for y := 0; y < 512; y++ {
		for x := 0; x < 512; x++ {
			img.SetRGBA(x, y, color.RGBA{uint8((x * 7) ^ y), uint8((y * 13) ^ x), uint8(x + y), 255})
		}
	}
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, img, &jpeg.Options{Quality: 90}); err != nil {
		b.Fatal(err)
	}
	f, err := os.Create(cbzPath)
	if err != nil {
		b.Fatal(err)
	}
	zw := zip.NewWriter(f)
	for i := 1; i <= 30; i++ {
		w, _ := zw.Create(filepath.ToSlash(string(rune('a'+(i/26))) + "_" + string(rune('a'+(i%26))) + ".jpg"))
		_, _ = w.Write(jpg.Bytes())
	}
	_ = zw.Close()
	_ = f.Close()

	pool := NewPool(8, time.Minute)
	defer pool.Close()

	// Warm up pool entry.
	dst := make([]byte, 0, 256*1024)
	if _, _, err := pool.ReadPageByIndex(cbzPath, 1, dst); err != nil {
		b.Fatal(err)
	}

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		raw, _, err := pool.ReadPageByIndex(cbzPath, (i%30)+1, dst)
		if err != nil {
			b.Fatal(err)
		}
		dst = raw[:0]
	}
}

func BenchmarkScanInspectLegacy(b *testing.B) {
	dir := b.TempDir()
	cbzPath := filepath.Join(dir, "inspect.cbz")
	f, err := os.Create(cbzPath)
	if err != nil {
		b.Fatal(err)
	}
	zw := zip.NewWriter(f)
	payload := bytes.Repeat([]byte{0xAB}, 4096)
	for i := 1; i <= 100; i++ {
		w, _ := zw.Create(filepath.ToSlash("chapter01/page_" + string(rune('0'+(i/100)%10)) + string(rune('0'+(i/10)%10)) + string(rune('0'+i%10)) + ".jpg"))
		_, _ = w.Write(payload)
	}
	_ = zw.Close()
	_ = f.Close()

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, _, _, err := ComputeFingerprint(cbzPath); err != nil {
			b.Fatal(err)
		}
		if _, err := CountPages(cbzPath); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkInspectCBZ(b *testing.B) {
	dir := b.TempDir()
	cbzPath := filepath.Join(dir, "inspect.cbz")
	f, err := os.Create(cbzPath)
	if err != nil {
		b.Fatal(err)
	}
	zw := zip.NewWriter(f)
	payload := bytes.Repeat([]byte{0xAB}, 4096)
	for i := 1; i <= 100; i++ {
		w, _ := zw.Create(filepath.ToSlash("chapter01/page_" + string(rune('0'+(i/100)%10)) + string(rune('0'+(i/10)%10)) + string(rune('0'+i%10)) + ".jpg"))
		_, _ = w.Write(payload)
	}
	_ = zw.Close()
	_ = f.Close()

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := InspectCBZ(cbzPath); err != nil {
			b.Fatal(err)
		}
	}
}
