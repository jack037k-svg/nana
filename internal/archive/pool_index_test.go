package archive

import (
	"bytes"
	"errors"
	"image/color"
	"io"
	"path/filepath"
	"testing"
	"time"
)

func TestOpenPageByIndex(t *testing.T) {
	dir := t.TempDir()
	cbzPath := filepath.Join(dir, "index.cbz")
	img1 := makeSampleJPEG(t, 32, 32, color.RGBA{255, 0, 0, 255})
	img2 := makeSampleJPEG(t, 32, 32, color.RGBA{0, 255, 0, 255})
	img10 := makeSampleJPEG(t, 32, 32, color.RGBA{0, 0, 255, 255})
	writeTestCBZ(t, cbzPath, map[string][]byte{
		"page10.jpg": img10,
		"page2.jpg":  img2,
		"page1.jpg":  img1,
	}, nil)

	pool := NewPool(8, time.Minute)
	defer pool.Close()

	// Natural sort order: page1 (1), page2 (2), page10 (3).
	cases := []struct {
		index int
		want  []byte
		path  string
	}{
		{1, img1, "page1.jpg"},
		{2, img2, "page2.jpg"},
		{3, img10, "page10.jpg"},
	}
	for _, tc := range cases {
		stream, err := pool.OpenPageByIndex(cbzPath, tc.index)
		if err != nil {
			t.Fatalf("OpenPageByIndex(%d): %v", tc.index, err)
		}
		got, err := io.ReadAll(stream)
		_ = stream.Close()
		if err != nil {
			t.Fatalf("read index %d: %v", tc.index, err)
		}
		if !bytes.Equal(got, tc.want) || stream.Path != tc.path {
			t.Fatalf("index %d: path=%q len=%d, want path=%q len=%d", tc.index, stream.Path, len(got), tc.path, len(tc.want))
		}
	}

	for _, bad := range []int{0, -1, 4, 999} {
		if _, err := pool.OpenPageByIndex(cbzPath, bad); !errors.Is(err, ErrPageNotFound) {
			t.Fatalf("OpenPageByIndex(%d) err=%v, want ErrPageNotFound", bad, err)
		}
	}
}
