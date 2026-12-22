package archive

import (
	"archive/zip"
	"cmp"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"golang.org/x/text/encoding/japanese"

	"nana/internal/model"
)

const (
	fingerprintChunkSize = 64 * 1024 // 64KB head + 64KB tail
	legacyLRRChunkSize   = 512 * 1024
)

var fingerprintBufPool = sync.Pool{
	New: func() any {
		b := make([]byte, fingerprintChunkSize)
		return &b
	},
}

// CBZInfo holds the fingerprint, file metadata, and image page count extracted in a single file open.
type CBZInfo struct {
	Fingerprint []byte
	FileSize    int64
	FileMtimeNs int64
	PageCount   int
}

var (
	// ErrPageNotFound is returned when the requested page path does not exist in the archive.
	ErrPageNotFound = errors.New("page not found in archive")
	// ErrEmptyArchive is returned when an archive has no readable image pages.
	ErrEmptyArchive = errors.New("archive contains no image pages")
	// ErrPoolClosed is returned when operations are attempted on a closed Pool.
	ErrPoolClosed = errors.New("archive pool is closed")
)

var supportedImageExts = map[string]string{
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".png":  "image/png",
	".gif":  "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".bmp":  "image/bmp",
	".jxl":  "image/jxl",
	".svg":  "image/svg+xml",
}

// IsSupportedArchiveExt reports whether the file extension is a supported CBZ/ZIP archive.
func IsSupportedArchiveExt(filename string) bool {
	ext := strings.ToLower(filepath.Ext(filename))
	return ext == ".cbz" || ext == ".zip"
}

func openAndFingerprint(filePath string) (*os.File, []byte, int64, int64, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, nil, 0, 0, err
	}
	st, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, nil, 0, 0, err
	}
	size := st.Size()
	mtimeNs := st.ModTime().UnixNano()
	fp, err := computeFingerprintFromFile(f, size)
	if err != nil {
		_ = f.Close()
		return nil, nil, 0, 0, err
	}
	return f, fp, size, mtimeNs, nil
}

// ComputeFingerprint computes nana's CBZ-optimized 128-bit fingerprint:
// SHA-256(head 64KB || tail 64KB || big-endian uint64 file_size)[:16].
// Including the tail covers the ZIP Central Directory (all entry names and CRCs).
func ComputeFingerprint(filePath string) ([]byte, int64, int64, error) {
	f, fp, size, mtimeNs, err := openAndFingerprint(filePath)
	if err != nil {
		return nil, 0, 0, err
	}
	_ = f.Close()
	return fp, size, mtimeNs, nil
}

// InspectCBZ computes the fingerprint and counts image pages in a single file open
// without sorting page names or building sort keys.
func InspectCBZ(filePath string) (CBZInfo, error) {
	f, fp, size, mtimeNs, err := openAndFingerprint(filePath)
	if err != nil {
		return CBZInfo{}, err
	}
	defer f.Close()

	zr, err := zip.NewReader(f, size)
	if err != nil {
		return CBZInfo{}, fmt.Errorf("open cbz %q: %w", filePath, err)
	}

	pageCount := countImagePages(zr.File)
	if pageCount == 0 {
		return CBZInfo{}, ErrEmptyArchive
	}
	return CBZInfo{
		Fingerprint: fp,
		FileSize:    size,
		FileMtimeNs: mtimeNs,
		PageCount:   pageCount,
	}, nil
}

func computeFingerprintFromFile(f *os.File, size int64) ([]byte, error) {
	h := sha256.New()
	bufPtr := fingerprintBufPool.Get().(*[]byte)
	buf := *bufPtr
	defer fingerprintBufPool.Put(bufPtr)

	if size <= fingerprintChunkSize*2 {
		if _, err := io.CopyBuffer(h, f, buf); err != nil {
			return nil, err
		}
	} else {
		if _, err := io.ReadFull(f, buf); err != nil {
			return nil, err
		}
		h.Write(buf)

		if _, err := f.Seek(size-fingerprintChunkSize, io.SeekStart); err != nil {
			return nil, err
		}
		if _, err := io.ReadFull(f, buf); err != nil {
			return nil, err
		}
		h.Write(buf)
	}

	var sizeBuf [8]byte
	binary.BigEndian.PutUint64(sizeBuf[:], uint64(size))
	h.Write(sizeBuf[:])

	var sum [sha256.Size]byte
	h.Sum(sum[:0])
	fp := make([]byte, 16)
	copy(fp, sum[:16])
	return fp, nil
}

// ComputeLegacyLRRArcID computes LANraragi's 40-char hex SHA-1 of the first 512KB.
// Used only during one-time migration from LANraragi backup.json.
func ComputeLegacyLRRArcID(filePath string) (string, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	h := sha1.New()
	if _, err := io.CopyN(h, f, legacyLRRChunkSize); err != nil && !errors.Is(err, io.EOF) {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// CountPages returns the number of image pages in a CBZ without sorting or building page maps.
func CountPages(filePath string) (int, error) {
	rc, err := zip.OpenReader(filePath)
	if err != nil {
		return 0, err
	}
	defer rc.Close()
	return countImagePages(rc.File), nil
}

func iterZIPImages(files []*zip.File, fn func(cleanPath, contentType string, f *zip.File)) {
	var sjisDec interface{ String(string) (string, error) }
	for _, f := range files {
		if f.FileInfo().IsDir() {
			continue
		}
		name := f.Name
		if f.Flags&0x800 == 0 && !utf8.ValidString(name) {
			if sjisDec == nil {
				sjisDec = japanese.ShiftJIS.NewDecoder()
			}
			if decoded, err := sjisDec.String(name); err == nil && utf8.ValidString(decoded) {
				name = decoded
			}
		}
		clean := strings.TrimPrefix(path.Clean("/"+strings.ReplaceAll(name, `\`, "/")), "/")
		if clean == "" {
			continue
		}
		ignored := false
		for _, seg := range strings.Split(clean, "/") {
			if IsIgnoredEntryName(seg) {
				ignored = true
				break
			}
		}
		if ignored {
			continue
		}
		base := path.Base(clean)
		ct, ok := ImageContentType(base)
		if !ok {
			continue
		}
		fn(clean, ct, f)
	}
}

func countImagePages(files []*zip.File) int {
	count := 0
	iterZIPImages(files, func(_, _ string, _ *zip.File) {
		count++
	})
	return count
}

func buildSortedPages(raw []PageMeta) []PageMeta {
	type sortable struct {
		meta    PageMeta
		sortKey string
	}
	list := make([]sortable, len(raw))
	for i, m := range raw {
		list[i] = sortable{
			meta:    m,
			sortKey: model.NaturalSortKey(m.Path),
		}
	}
	slices.SortFunc(list, func(a, b sortable) int {
		if c := cmp.Compare(a.sortKey, b.sortKey); c != 0 {
			return c
		}
		return cmp.Compare(a.meta.Path, b.meta.Path)
	})

	pages := make([]PageMeta, len(list))
	for i := range list {
		list[i].meta.Index = i + 1
		pages[i] = list[i].meta
	}
	return pages
}

func extractSortedPages(files []*zip.File) []PageMeta {
	raw := make([]PageMeta, 0, len(files))
	iterZIPImages(files, func(clean, ct string, f *zip.File) {
		raw = append(raw, PageMeta{
			Path:        clean,
			ContentType: ct,
			Size:        int64(f.UncompressedSize64),
			zipFile:     f,
		})
	})
	return buildSortedPages(raw)
}
