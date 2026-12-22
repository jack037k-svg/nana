package library

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"nana/internal/archive"
	"nana/internal/model"
	"nana/internal/store"
)

// UploadMetadata holds optional user-supplied metadata for a newly uploaded archive.
type UploadMetadata struct {
	Title   string
	Tags    string
	Summary string
}

// CreateUploadTempFile creates a temporary file inside the content root so the final rename is atomic.
func (s *Service) CreateUploadTempFile() (*os.File, error) {
	if err := os.MkdirAll(s.root.Dir(), 0o755); err != nil {
		return nil, fmt.Errorf("prepare content dir: %w", err)
	}
	return os.CreateTemp(s.root.Dir(), ".upload-*.tmp")
}

// CleanupStaleTempFiles removes orphaned upload/backup temp artifacts older than maxAge.
func (s *Service) CleanupStaleTempFiles(maxAge time.Duration) {
	cutoff := time.Now().Add(-maxAge)
	if entries, err := os.ReadDir(s.root.Dir()); err == nil {
		for _, e := range entries {
			if e.IsDir() || !strings.HasPrefix(e.Name(), ".upload-") || !strings.HasSuffix(e.Name(), ".tmp") {
				continue
			}
			if info, err := e.Info(); err == nil && info.ModTime().Before(cutoff) {
				_ = os.Remove(filepath.Join(s.root.Dir(), e.Name()))
			}
		}
	}
	backupParent := s.backupParentDir()
	if entries, err := os.ReadDir(backupParent); err == nil {
		for _, e := range entries {
			if !e.IsDir() || !strings.HasPrefix(e.Name(), "nana-backup-") {
				continue
			}
			if info, err := e.Info(); err == nil && info.ModTime().Before(cutoff) {
				_ = os.RemoveAll(filepath.Join(backupParent, e.Name()))
			}
		}
	}
}

// CommitUploadedFile validates tmpFilePath as a non-empty CBZ/ZIP, moves it to a collision-free
// target in the content root, indexes it immediately, and applies optional metadata additively.
func (s *Service) CommitUploadedFile(ctx context.Context, tmpFilePath, origName string, meta UploadMetadata) (pubID string, committed bool, err error) {
	pageCount, err := archive.CountPages(tmpFilePath)
	if err != nil {
		return "", false, fmt.Errorf("%w: invalid CBZ/ZIP archive: %w", store.ErrInvalidInput, err)
	}
	if pageCount == 0 {
		return "", false, fmt.Errorf("%w: archive contains no supported image pages", store.ErrInvalidInput)
	}

	s.uploadMu.Lock()
	dstPath, pathErr := uniqueTargetPath(s.root.Dir(), sanitizeUploadFilename(origName))
	var renameErr error
	if pathErr == nil {
		renameErr = os.Rename(tmpFilePath, dstPath)
	}
	s.uploadMu.Unlock()
	if pathErr != nil {
		return "", false, fmt.Errorf("allocate archive filename: %w", pathErr)
	}
	if renameErr != nil {
		return "", false, fmt.Errorf("save archive: %w", renameErr)
	}

	pubID, err = s.scanner.ScanSingleFile(ctx, dstPath)
	if err != nil {
		_ = os.Remove(dstPath)
		return "", true, fmt.Errorf("index uploaded archive: %w", err)
	}

	var titlePtr, summaryPtr *string
	if meta.Title != "" {
		t := meta.Title
		titlePtr = &t
	}
	if meta.Summary != "" {
		sm := meta.Summary
		summaryPtr = &sm
	}
	var addTags []model.Tag
	if meta.Tags != "" {
		addTags = model.ParseTags(meta.Tags)
	}
	if titlePtr != nil || summaryPtr != nil || len(addTags) > 0 {
		if err := s.store.ApplyUploadMetadata(ctx, pubID, titlePtr, summaryPtr, addTags); err != nil {
			return pubID, true, err
		}
	}
	return pubID, true, nil
}

func sanitizeUploadFilename(name string) string {
	base := filepath.Base(name)
	replacer := strings.NewReplacer("/", "_", `\`, "_", "\x00", "")
	clean := strings.TrimLeft(strings.TrimSpace(replacer.Replace(base)), ".")
	clean = strings.TrimSpace(clean)
	if clean == "" || clean == "." || clean == ".." {
		return "upload.cbz"
	}
	ext := strings.ToLower(filepath.Ext(clean))
	if ext != ".cbz" && ext != ".zip" {
		clean += ".cbz"
	}
	return clean
}

func uniqueTargetPath(dir, filename string) (string, error) {
	candidate := filepath.Join(dir, filename)
	if _, err := os.Stat(candidate); errors.Is(err, os.ErrNotExist) {
		return candidate, nil
	} else if err != nil {
		return "", err
	}
	ext := filepath.Ext(filename)
	stem := strings.TrimSuffix(filename, ext)
	for i := 1; i < 10000; i++ {
		c := filepath.Join(dir, fmt.Sprintf("%s (%d)%s", stem, i, ext))
		if _, err := os.Stat(c); errors.Is(err, os.ErrNotExist) {
			return c, nil
		} else if err != nil {
			return "", err
		}
	}
	var suffix [6]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return "", err
	}
	c := filepath.Join(dir, fmt.Sprintf("%s-%s%s", stem, hex.EncodeToString(suffix[:]), ext))
	if _, err := os.Stat(c); errors.Is(err, os.ErrNotExist) {
		return c, nil
	} else if err != nil {
		return "", err
	}
	return "", errors.New("could not find unique target path")
}
