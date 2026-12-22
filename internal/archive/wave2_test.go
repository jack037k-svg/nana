package archive

import (
	"archive/zip"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func writeRawZIP(t *testing.T, dst string, entries map[string][]byte) {
	t.Helper()
	f, err := os.Create(dst)
	if err != nil {
		t.Fatalf("create zip: %v", err)
	}
	zw := zip.NewWriter(f)
	for name, body := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write(body); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("file close: %v", err)
	}
}

func TestInspectCBZRejectsEmptyAndIgnoresNestedIgnoredDirs(t *testing.T) {
	tmp := t.TempDir()

	emptyPath := filepath.Join(tmp, "empty.cbz")
	writeRawZIP(t, emptyPath, map[string][]byte{"readme.txt": []byte("hello")})
	if _, err := InspectCBZ(emptyPath); !errors.Is(err, ErrEmptyArchive) {
		t.Fatalf("InspectCBZ(empty) err=%v, want ErrEmptyArchive", err)
	}

	nestedPath := filepath.Join(tmp, "nested.cbz")
	writeRawZIP(t, nestedPath, map[string][]byte{
		"01.jpg":                  []byte("img1"),
		"book/__MACOSX/._01.jpg":  []byte("junk"),
		"book/.hidden/secret.jpg": []byte("junk"),
	})
	info, err := InspectCBZ(nestedPath)
	if err != nil {
		t.Fatalf("InspectCBZ(nested): %v", err)
	}
	if info.PageCount != 1 {
		t.Fatalf("PageCount=%d, want 1", info.PageCount)
	}
}

func TestPoolReadPageStrictVsClampedAndListPagesClearsZipFile(t *testing.T) {
	tmp := t.TempDir()
	cbzPath := filepath.Join(tmp, "sample.cbz")
	writeRawZIP(t, cbzPath, map[string][]byte{
		"01.jpg": []byte("page-one-data"),
		"02.jpg": []byte("page-two-data"),
	})

	pool := NewPool(4, time.Minute)
	defer pool.Close()

	pages, err := pool.ListPages(cbzPath)
	if err != nil {
		t.Fatalf("ListPages: %v", err)
	}
	for _, p := range pages {
		if p.zipFile != nil {
			t.Fatalf("ListPages retained non-nil zipFile pointer for %q", p.Path)
		}
	}

	if _, _, err := pool.ReadPageByIndex(cbzPath, 99, nil); !errors.Is(err, ErrPageNotFound) {
		t.Fatalf("ReadPageByIndex(99) err=%v, want ErrPageNotFound", err)
	}
	if _, _, err := pool.ReadPageByIndex(cbzPath, 0, nil); !errors.Is(err, ErrPageNotFound) {
		t.Fatalf("ReadPageByIndex(0) err=%v, want ErrPageNotFound", err)
	}
	data, meta, err := pool.ReadPageByIndexClamped(cbzPath, 99, nil)
	if err != nil || meta.Index != 2 || string(data) != "page-two-data" {
		t.Fatalf("ReadPageByIndexClamped(99): data=%q meta=%+v err=%v", string(data), meta, err)
	}
}
