package archive

import (
	"archive/zip"
	"bytes"
	"context"
	"image/color"
	"io"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

func TestFolderPoolInspectStreamAndCBZDownload(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "[Circle A] Sample Folder Vol.1.5")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	img1 := makeSampleJPEG(t, 64, 64, color.RGBA{255, 0, 0, 255})
	img2 := makeSampleJPEG(t, 64, 64, color.RGBA{0, 255, 0, 255})
	img10 := makeSampleJPEG(t, 64, 64, color.RGBA{0, 0, 255, 255})

	files := map[string][]byte{
		"page10.jpg":  img10,
		"page2.jpg":   img2,
		"page1.jpg":   img1,
		".hidden.jpg": img1,
		"Thumbs.db":   []byte("junk"),
		"notes.txt":   []byte("readme"),
	}
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
	}

	info1, err := InspectDir(dir)
	if err != nil {
		t.Fatalf("InspectDir: %v", err)
	}
	if len(info1.Fingerprint) != 16 || info1.PageCount != 3 {
		t.Fatalf("unexpected InspectDir result: %+v", info1)
	}
	wantSize := int64(len(img1) + len(img2) + len(img10))
	if info1.FileSize != wantSize {
		t.Fatalf("FileSize=%d, want %d", info1.FileSize, wantSize)
	}

	// Inspect() dispatches to InspectDir for directories and produces identical fingerprint.
	info2, err := Inspect(dir)
	if err != nil {
		t.Fatalf("Inspect: %v", err)
	}
	if !bytes.Equal(info1.Fingerprint, info2.Fingerprint) {
		t.Fatalf("fingerprint mismatch: %x vs %x", info1.Fingerprint, info2.Fingerprint)
	}

	pool := NewPool(8, time.Minute)
	defer pool.Close()

	pages, err := pool.ListPages(dir)
	if err != nil {
		t.Fatalf("ListPages: %v", err)
	}
	if len(pages) != 3 {
		t.Fatalf("len(pages)=%d, want 3", len(pages))
	}
	wantOrder := []string{"page1.jpg", "page2.jpg", "page10.jpg"}
	for i, want := range wantOrder {
		if pages[i].Path != want || pages[i].Index != i+1 {
			t.Fatalf("page[%d]=%+v, want path=%s index=%d", i, pages[i], want, i+1)
		}
	}

	stream, err := pool.OpenPage(dir, "page2.jpg")
	if err != nil {
		t.Fatalf("OpenPage: %v", err)
	}
	gotBytes, err := io.ReadAll(stream)
	_ = stream.Close()
	if err != nil || !bytes.Equal(gotBytes, img2) || stream.ContentType != "image/jpeg" {
		t.Fatalf("OpenPage mismatch: err=%v ct=%s len=%d", err, stream.ContentType, len(gotBytes))
	}

	if _, err := pool.OpenPage(dir, "missing.jpg"); err != ErrPageNotFound {
		t.Fatalf("expected ErrPageNotFound, got %v", err)
	}

	raw, meta, err := pool.ReadPageByIndex(dir, 3, make([]byte, 0, 1024))
	if err != nil || meta.ContentType != "image/jpeg" || !bytes.Equal(raw, img10) {
		t.Fatalf("ReadPageByIndex(3) mismatch: err=%v ct=%s len=%d", err, meta.ContentType, len(raw))
	}

	// Verify on-the-fly CBZ export produces a valid uncompressed ZIP in natural order.
	var zipBuf bytes.Buffer
	if err := WriteFolderAsCBZ(&zipBuf, dir); err != nil {
		t.Fatalf("WriteFolderAsCBZ: %v", err)
	}
	zr, err := zip.NewReader(bytes.NewReader(zipBuf.Bytes()), int64(zipBuf.Len()))
	if err != nil {
		t.Fatalf("zip.NewReader: %v", err)
	}
	if len(zr.File) != 3 {
		t.Fatalf("exported zip entries=%d, want 3", len(zr.File))
	}
	for i, want := range wantOrder {
		if zr.File[i].Name != want || zr.File[i].Method != zip.Store {
			t.Fatalf("zip[%d]: name=%s method=%d, want name=%s Store", i, zr.File[i].Name, zr.File[i].Method, want)
		}
	}
}

func TestDeleteFolderImagesSafety(t *testing.T) {
	img := makeSampleJPEG(t, 16, 16, color.RGBA{10, 20, 30, 255})

	// Case 1: images only -> removes images and the now-empty directory.
	dirOnly := filepath.Join(t.TempDir(), "images-only")
	if err := os.MkdirAll(dirOnly, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	_ = os.WriteFile(filepath.Join(dirOnly, "01.jpg"), img, 0o644)
	_ = os.WriteFile(filepath.Join(dirOnly, "02.jpg"), img, 0o644)

	if err := DeleteFolderImages(dirOnly); err != nil {
		t.Fatalf("DeleteFolderImages(only): %v", err)
	}
	if _, err := os.Stat(dirOnly); !os.IsNotExist(err) {
		t.Fatalf("expected empty folder to be removed, stat err=%v", err)
	}

	// Case 2: images + non-image file -> removes only images, preserves folder and non-image file.
	dirMixed := filepath.Join(t.TempDir(), "mixed")
	if err := os.MkdirAll(dirMixed, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	_ = os.WriteFile(filepath.Join(dirMixed, "01.jpg"), img, 0o644)
	keepFile := filepath.Join(dirMixed, "memo.txt")
	_ = os.WriteFile(keepFile, []byte("keep me"), 0o644)

	if err := DeleteFolderImages(dirMixed); err != nil {
		t.Fatalf("DeleteFolderImages(mixed): %v", err)
	}
	if _, err := os.Stat(filepath.Join(dirMixed, "01.jpg")); !os.IsNotExist(err) {
		t.Fatalf("expected 01.jpg to be removed")
	}
	if _, err := os.Stat(keepFile); err != nil {
		t.Fatalf("expected memo.txt to be preserved: %v", err)
	}
}

func TestWalkContentDirLeafRules(t *testing.T) {
	root := t.TempDir()
	img := makeSampleJPEG(t, 16, 16, color.RGBA{100, 150, 200, 255})

	// 1. Stray image directly in root must NOT turn root into an archive.
	_ = os.WriteFile(filepath.Join(root, "root_cover.jpg"), img, 0o644)

	// 2. Parent folder with cover.jpg + sibling CBZ + child leaf image folder:
	//    parent must NOT be registered; CBZ and child leaf folder MUST be registered.
	authorDir := filepath.Join(root, "AuthorA")
	leafDir := filepath.Join(authorDir, "BookFolder")
	_ = os.MkdirAll(leafDir, 0o755)
	_ = os.WriteFile(filepath.Join(authorDir, "cover.jpg"), img, 0o644)
	writeTestCBZ(t, filepath.Join(authorDir, "BookArchive.cbz"), map[string][]byte{"01.jpg": img}, nil)
	_ = os.WriteFile(filepath.Join(leafDir, "01.jpg"), img, 0o644)

	// 3. Folder containing a subdirectory AND direct image -> only leaf subdir registered.
	seriesDir := filepath.Join(root, "SeriesB")
	chDir := filepath.Join(seriesDir, "Ch01")
	_ = os.MkdirAll(chDir, 0o755)
	_ = os.WriteFile(filepath.Join(seriesDir, "banner.jpg"), img, 0o644)
	_ = os.WriteFile(filepath.Join(chDir, "01.jpg"), img, 0o644)

	// 4. Hidden directory must be skipped.
	hiddenDir := filepath.Join(root, ".hidden")
	_ = os.MkdirAll(hiddenDir, 0o755)
	_ = os.WriteFile(filepath.Join(hiddenDir, "01.jpg"), img, 0o644)

	var found []string
	err := WalkContentDir(context.Background(), root, func(item DiscoveredItem) error {
		found = append(found, item.RelPath+"("+item.Ext+")")
		return nil
	}, nil)
	if err != nil {
		t.Fatalf("WalkContentDir: %v", err)
	}
	sort.Strings(found)

	want := []string{
		"AuthorA/BookArchive.cbz(cbz)",
		"AuthorA/BookFolder(dir)",
		"SeriesB/Ch01(dir)",
	}
	if len(found) != len(want) {
		t.Fatalf("found=%v, want=%v", found, want)
	}
	for i := range want {
		if found[i] != want[i] {
			t.Fatalf("found[%d]=%q, want %q (all=%v)", i, found[i], want[i], found)
		}
	}
}
