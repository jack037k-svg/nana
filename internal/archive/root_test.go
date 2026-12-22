package archive

import (
	"path/filepath"
	"testing"
)

func TestContentRootBoundaryValidation(t *testing.T) {
	base := t.TempDir()
	rootDir := filepath.Join(base, "content")
	root := NewContentRoot(rootDir)

	for _, bad := range []string{"", "   ", ".", "..", "../content2/a.cbz", "/etc/passwd", `\windows\a.cbz`} {
		if got, err := root.AbsPath(bad); err == nil {
			t.Errorf("AbsPath(%q) = %q, want error", bad, got)
		}
	}

	okPath, err := root.AbsPath("artist/book.cbz")
	if err != nil {
		t.Fatalf("AbsPath valid failed: %v", err)
	}
	rel, err := root.RelPath(okPath)
	if err != nil || rel != "artist/book.cbz" {
		t.Fatalf("RelPath(%q) = (%q, %v), want (artist/book.cbz, nil)", okPath, rel, err)
	}

	for _, badTarget := range []string{rootDir, filepath.Join(base, "content2", "book.cbz"), filepath.Join(base, "other.cbz")} {
		if got, err := root.RelPath(badTarget); err == nil {
			t.Errorf("RelPath(%q) = %q, want error", badTarget, got)
		}
	}
}
