package archive

import (
	"archive/zip"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"nana/internal/model"
)

// DirExtension is the extension value stored for image-folder archives.
const DirExtension = "dir"

// DiscoveredItem represents a CBZ/ZIP file or leaf image folder found during content scanning.
type DiscoveredItem struct {
	AbsPath string
	RelPath string
	Size    int64
	MtimeNs int64
	Ext     string
	IsDir   bool
}

// IsSupportedImageExt reports whether the filename has a supported image extension.
func IsSupportedImageExt(filename string) bool {
	ext := strings.ToLower(filepath.Ext(filename))
	_, ok := supportedImageExts[ext]
	return ok
}

// IsIgnoredEntryName reports whether a file or directory base name should be ignored.
func IsIgnoredEntryName(name string) bool {
	if name == "" || strings.HasPrefix(name, ".") {
		return true
	}
	return strings.EqualFold(name, "Thumbs.db") || strings.EqualFold(name, "__MACOSX")
}

// ImageContentType returns the MIME content type for a supported image filename.
func ImageContentType(filename string) (string, bool) {
	ext := strings.ToLower(filepath.Ext(filename))
	ct, ok := supportedImageExts[ext]
	return ct, ok
}

func readDirImageEntries(dirPath string) ([]os.DirEntry, error) {
	entries, err := os.ReadDir(dirPath)
	if err != nil {
		return nil, err
	}
	imgs := make([]os.DirEntry, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || entry.Type()&fs.ModeSymlink != 0 {
			continue
		}
		name := entry.Name()
		if IsIgnoredEntryName(name) || !IsSupportedImageExt(name) {
			continue
		}
		imgs = append(imgs, entry)
	}
	return imgs, nil
}

// dirEffectiveMtimeNs computes the maximum mtime across the directory itself and
// all supported image entries inside it so in-place image edits invalidate caches.
func dirEffectiveMtimeNs(dirPath string, dirInfo os.FileInfo) (int64, error) {
	maxMtimeNs := dirInfo.ModTime().UnixNano()
	entries, err := readDirImageEntries(dirPath)
	if err != nil {
		return 0, err
	}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if mt := info.ModTime().UnixNano(); mt > maxMtimeNs {
			maxMtimeNs = mt
		}
	}
	return maxMtimeNs, nil
}

// WalkContentDir walks rootDir in a single pass, yielding both supported CBZ/ZIP files
// and leaf image folders (non-root directories that directly contain at least one supported
// image and contain no non-hidden subdirectories or supported archive files).
// Returning filepath.SkipAll from onItem stops the walk cleanly without error.
func WalkContentDir(
	ctx context.Context,
	rootDir string,
	onItem func(DiscoveredItem) error,
	onErr func(p string, err error),
) error {
	cleanRoot := filepath.Clean(rootDir)
	err := walkDirRecursive(ctx, cleanRoot, cleanRoot, onItem, onErr)
	if errors.Is(err, filepath.SkipAll) {
		return nil
	}
	return err
}

func walkDirRecursive(
	ctx context.Context,
	rootDir string,
	dir string,
	onItem func(DiscoveredItem) error,
	onErr func(p string, err error),
) error {
	if err := ctx.Err(); err != nil {
		return err
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		if dir == rootDir {
			return err
		}
		if onErr != nil {
			onErr(dir, err)
			return nil
		}
		return err
	}

	var (
		subdirs    []os.DirEntry
		cbzEntries []os.DirEntry
		imgEntries []os.DirEntry
	)

	for _, entry := range entries {
		// Skip symlinks consistently so Lstat/Stat never diverge across differential scans.
		if entry.Type()&fs.ModeSymlink != 0 {
			continue
		}
		name := entry.Name()
		if entry.IsDir() {
			if IsIgnoredEntryName(name) {
				continue
			}
			subdirs = append(subdirs, entry)
			continue
		}
		if IsIgnoredEntryName(name) {
			continue
		}
		if IsSupportedArchiveExt(name) {
			cbzEntries = append(cbzEntries, entry)
			continue
		}
		if IsSupportedImageExt(name) {
			imgEntries = append(imgEntries, entry)
		}
	}

	for _, entry := range cbzEntries {
		if err := ctx.Err(); err != nil {
			return err
		}
		p := filepath.Join(dir, entry.Name())
		info, err := entry.Info()
		if err != nil {
			if onErr != nil {
				onErr(p, err)
			}
			continue
		}
		relOS, err := filepath.Rel(rootDir, p)
		if err != nil {
			if onErr != nil {
				onErr(p, err)
			}
			continue
		}
		item := DiscoveredItem{
			AbsPath: p,
			RelPath: filepath.ToSlash(relOS),
			Size:    info.Size(),
			MtimeNs: info.ModTime().UnixNano(),
			Ext:     strings.TrimPrefix(strings.ToLower(filepath.Ext(entry.Name())), "."),
			IsDir:   false,
		}
		if err := onItem(item); err != nil {
			return err
		}
	}

	// Leaf image folder: non-root dir with >=1 direct image, 0 subdirs, and 0 CBZ/ZIP files.
	if dir != rootDir && len(subdirs) == 0 && len(cbzEntries) == 0 && len(imgEntries) > 0 {
		dirInfo, err := os.Stat(dir)
		if err != nil {
			if onErr != nil {
				onErr(dir, err)
			}
		} else {
			var totalSize int64
			maxMtimeNs := dirInfo.ModTime().UnixNano()
			validImgs := 0
			for _, img := range imgEntries {
				info, err := img.Info()
				if err != nil {
					if onErr != nil {
						onErr(filepath.Join(dir, img.Name()), err)
					}
					continue
				}
				validImgs++
				totalSize += info.Size()
				if mt := info.ModTime().UnixNano(); mt > maxMtimeNs {
					maxMtimeNs = mt
				}
			}
			if validImgs > 0 {
				relOS, err := filepath.Rel(rootDir, dir)
				if err != nil {
					if onErr != nil {
						onErr(dir, err)
					}
				} else {
					item := DiscoveredItem{
						AbsPath: dir,
						RelPath: filepath.ToSlash(relOS),
						Size:    totalSize,
						MtimeNs: maxMtimeNs,
						Ext:     DirExtension,
						IsDir:   true,
					}
					if err := onItem(item); err != nil {
						return err
					}
				}
			}
		}
	}

	for _, sub := range subdirs {
		if err := walkDirRecursive(ctx, rootDir, filepath.Join(dir, sub.Name()), onItem, onErr); err != nil {
			return err
		}
	}
	return nil
}

// Inspect inspects either a CBZ/ZIP file or an image folder and returns its metadata and fingerprint.
func Inspect(archivePath string) (CBZInfo, error) {
	st, err := os.Stat(archivePath)
	if err != nil {
		return CBZInfo{}, err
	}
	if st.IsDir() {
		return InspectDir(archivePath)
	}
	return InspectCBZ(archivePath)
}

// InspectDir computes a stable 128-bit fingerprint, aggregate image size, latest mtime,
// and image page count for a leaf image folder.
func InspectDir(dirPath string) (CBZInfo, error) {
	dirInfo, err := os.Stat(dirPath)
	if err != nil {
		return CBZInfo{}, err
	}
	if !dirInfo.IsDir() {
		return CBZInfo{}, fmt.Errorf("not a directory: %q", dirPath)
	}

	entries, err := readDirImageEntries(dirPath)
	if err != nil {
		return CBZInfo{}, err
	}

	type imgMeta struct {
		name    string
		sortKey string
		size    int64
	}
	imgs := make([]imgMeta, 0, len(entries))
	var totalSize int64
	maxMtimeNs := dirInfo.ModTime().UnixNano()

	for _, entry := range entries {
		name := entry.Name()
		info, err := entry.Info()
		if err != nil {
			return CBZInfo{}, err
		}
		sz := info.Size()
		totalSize += sz
		if mt := info.ModTime().UnixNano(); mt > maxMtimeNs {
			maxMtimeNs = mt
		}
		imgs = append(imgs, imgMeta{
			name:    name,
			sortKey: model.NaturalSortKey(name),
			size:    sz,
		})
	}

	if len(imgs) == 0 {
		return CBZInfo{}, ErrEmptyArchive
	}

	slices.SortFunc(imgs, func(a, b imgMeta) int {
		if c := cmp.Compare(a.sortKey, b.sortKey); c != 0 {
			return c
		}
		return cmp.Compare(a.name, b.name)
	})

	h := sha256.New()
	h.Write([]byte("nana-dir-v1\x00"))
	var sizeBuf [8]byte
	for _, img := range imgs {
		h.Write([]byte(img.name))
		h.Write([]byte{0})
		binary.BigEndian.PutUint64(sizeBuf[:], uint64(img.size))
		h.Write(sizeBuf[:])
	}
	var sum [sha256.Size]byte
	h.Sum(sum[:0])
	fp := make([]byte, 16)
	copy(fp, sum[:16])

	return CBZInfo{
		Fingerprint: fp,
		FileSize:    totalSize,
		FileMtimeNs: maxMtimeNs,
		PageCount:   len(imgs),
	}, nil
}

func extractSortedDirPages(dirPath string) ([]PageMeta, error) {
	entries, err := readDirImageEntries(dirPath)
	if err != nil {
		return nil, fmt.Errorf("read image folder %q: %w", dirPath, err)
	}

	raw := make([]PageMeta, 0, len(entries))
	for _, entry := range entries {
		name := entry.Name()
		ct, ok := ImageContentType(name)
		if !ok {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		raw = append(raw, PageMeta{
			Path:        name,
			ContentType: ct,
			Size:        info.Size(),
			filePath:    filepath.Join(dirPath, name),
		})
	}
	return buildSortedPages(raw), nil
}

// WriteFolderAsCBZ streams all supported images in dirPath as an uncompressed (Store) ZIP/CBZ to w.
func WriteFolderAsCBZ(w io.Writer, dirPath string) error {
	pages, err := extractSortedDirPages(dirPath)
	if err != nil {
		return err
	}
	return WriteFolderPagesAsCBZ(w, pages)
}

// WriteFolderPagesAsCBZ streams pre-sorted directory PageMeta entries as an uncompressed (Store) ZIP/CBZ to w.
// Intentionally omits zw.Close() on error branches so incomplete downloads never get a valid ZIP footer.
func WriteFolderPagesAsCBZ(w io.Writer, pages []PageMeta) error {
	if len(pages) == 0 {
		return ErrEmptyArchive
	}

	zw := zip.NewWriter(w)
	for _, page := range pages {
		f, err := os.Open(page.filePath)
		if err != nil {
			return err
		}
		st, err := f.Stat()
		if err != nil {
			_ = f.Close()
			return err
		}
		hdr := &zip.FileHeader{
			Name:     page.Path,
			Method:   zip.Store,
			Modified: st.ModTime(),
		}
		ew, err := zw.CreateHeader(hdr)
		if err != nil {
			_ = f.Close()
			return err
		}
		_, copyErr := io.Copy(ew, f)
		closeErr := f.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return zw.Close()
}

// DeleteFolderImages removes only direct supported image files inside dirPath and removes
// dirPath itself only if it becomes completely empty afterward.
func DeleteFolderImages(dirPath string) error {
	entries, err := os.ReadDir(dirPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	var firstErr error
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if IsIgnoredEntryName(name) || !IsSupportedImageExt(name) {
			continue
		}
		if err := os.Remove(filepath.Join(dirPath, name)); err != nil && !errors.Is(err, os.ErrNotExist) && firstErr == nil {
			firstErr = err
		}
	}
	remaining, err := os.ReadDir(dirPath)
	if err == nil && len(remaining) == 0 {
		if rmErr := os.Remove(dirPath); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) && firstErr == nil {
			firstErr = rmErr
		}
	}
	return firstErr
}
