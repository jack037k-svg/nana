package archive

import (
	"fmt"
	"path/filepath"
	"strings"
)

// ContentRoot resolves and validates paths relative to a configured manga content directory.
type ContentRoot struct {
	raw string
	abs string
}

// NewContentRoot constructs a ContentRoot from rawDir, canonicalizing its absolute path.
func NewContentRoot(rawDir string) ContentRoot {
	abs, err := filepath.Abs(rawDir)
	if err != nil {
		abs = filepath.Clean(rawDir)
	}
	return ContentRoot{raw: rawDir, abs: abs}
}

// Dir returns the configured content directory path as provided.
func (r ContentRoot) Dir() string {
	return r.raw
}

// AbsDir returns the canonical absolute content directory path.
func (r ContentRoot) AbsDir() string {
	return r.abs
}

// AbsPath safely resolves a stored slash-separated relPath inside ContentRoot.
func (r ContentRoot) AbsPath(relPath string) (string, error) {
	trimmed := strings.TrimSpace(relPath)
	if trimmed == "" || strings.HasPrefix(trimmed, "/") || strings.HasPrefix(trimmed, `\`) || filepath.IsAbs(trimmed) || filepath.VolumeName(trimmed) != "" {
		return "", fmt.Errorf("invalid archive path: %q", relPath)
	}
	cleaned := filepath.Clean(filepath.FromSlash(trimmed))
	if cleaned == "." || cleaned == ".." {
		return "", fmt.Errorf("invalid archive path: %q", relPath)
	}
	full := filepath.Join(r.abs, cleaned)
	rel, err := filepath.Rel(r.abs, full)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("invalid archive path: %q", relPath)
	}
	return full, nil
}

// RelPath resolves an absolute or relative path to a normalized slash-separated path inside ContentRoot.
func (r ContentRoot) RelPath(targetPath string) (string, error) {
	resolved, err := filepath.Abs(targetPath)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(r.abs, resolved)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("path outside content dir: %q", targetPath)
	}
	return filepath.ToSlash(rel), nil
}
