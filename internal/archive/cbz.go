package archive

import (
	"archive/zip"
	"container/list"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/japanese"

	"nana/internal/model"
	"nana/internal/singleflight"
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
	// ErrPageNotFound is returned when the requested page path does not exist in the CBZ.
	ErrPageNotFound = errors.New("page not found in archive")
	// ErrEmptyArchive is returned when a CBZ has no readable image pages.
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

// ComputeFingerprint computes nana's CBZ-optimized 128-bit fingerprint:
// SHA-256(head 64KB || tail 64KB || big-endian uint64 file_size)[:16].
// Including the tail covers the ZIP Central Directory (all entry names and CRCs).
func ComputeFingerprint(filePath string) ([]byte, int64, int64, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, 0, 0, err
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		return nil, 0, 0, err
	}
	size := st.Size()
	mtimeNs := st.ModTime().UnixNano()

	fp, err := computeFingerprintFromFile(f, size)
	if err != nil {
		return nil, 0, 0, err
	}
	return fp, size, mtimeNs, nil
}

// InspectCBZ computes the fingerprint and counts image pages in a single file open
// without sorting page names or building sort keys.
func InspectCBZ(filePath string) (CBZInfo, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return CBZInfo{}, err
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		return CBZInfo{}, err
	}
	size := st.Size()
	mtimeNs := st.ModTime().UnixNano()

	fp, err := computeFingerprintFromFile(f, size)
	if err != nil {
		return CBZInfo{}, err
	}

	zr, err := zip.NewReader(f, size)
	if err != nil {
		return CBZInfo{}, fmt.Errorf("open cbz %q: %w", filePath, err)
	}

	return CBZInfo{
		Fingerprint: fp,
		FileSize:    size,
		FileMtimeNs: mtimeNs,
		PageCount:   countImagePages(zr.File),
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

// PageMeta describes one image entry inside a CBZ or image folder.
type PageMeta struct {
	Index       int
	Path        string // Clean UTF-8 slash path used in API
	ContentType string
	Size        int64
	zipFile     *zip.File
	filePath    string // Non-empty for directory-backed archives
}

type cachedZip struct {
	path      string
	isDir     bool
	mtimeNs   int64
	size      int64
	rc        *zip.ReadCloser
	pages     []PageMeta
	pageByKey map[string]*PageMeta
	refs      int
	evicted   bool
	lastUsed  time.Time
	elem      *list.Element
}

func (c *cachedZip) closeHandle() {
	if c.rc != nil {
		_ = c.rc.Close()
	}
}

// Pool caches open CBZ *zip.ReadCloser handles and sorted page lists in an LRU cache
// with reference counting so active page streams never encounter use-after-close.
type Pool struct {
	mu         sync.Mutex
	closed     bool
	maxEntries int
	idleTTL    time.Duration
	lru        *list.List
	items      map[string]*cachedZip
	openSF     singleflight.Group[string, struct{}]
}

// NewPool creates a new CBZ handle LRU cache.
func NewPool(maxEntries int, idleTTL time.Duration) *Pool {
	if maxEntries < 4 {
		maxEntries = 32
	}
	if idleTTL <= 0 {
		idleTTL = 5 * time.Minute
	}
	return &Pool{
		maxEntries: maxEntries,
		idleTTL:    idleTTL,
		lru:        list.New(),
		items:      make(map[string]*cachedZip, maxEntries),
	}
}

// Close closes all cached ZIP handles that are not currently pinned by active streams.
func (p *Pool) Close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed = true
	for k, entry := range p.items {
		delete(p.items, k)
		entry.evicted = true
		if entry.elem != nil {
			p.lru.Remove(entry.elem)
			entry.elem = nil
		}
		if entry.refs == 0 {
			entry.closeHandle()
		}
	}
}

// Invalidate removes a path from the cache (e.g. after file modification or deletion).
func (p *Pool) Invalidate(filePath string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if entry, ok := p.items[filePath]; ok {
		delete(p.items, filePath)
		entry.evicted = true
		if entry.elem != nil {
			p.lru.Remove(entry.elem)
			entry.elem = nil
		}
		if entry.refs == 0 {
			entry.closeHandle()
		}
	}
}

// acquire opens (or retrieves from LRU) a CBZ or image-folder entry and increments its refcount.
// Concurrent misses for the same filePath are coalesced via singleflight.
func (p *Pool) acquire(filePath string) (*cachedZip, error) {
	st, err := os.Stat(filePath)
	if err != nil {
		return nil, err
	}
	isDir := st.IsDir()
	mtimeNs := st.ModTime().UnixNano()
	size := st.Size()

	matchesStat := func(e *cachedZip) bool {
		if e.isDir != isDir || e.mtimeNs != mtimeNs {
			return false
		}
		return isDir || e.size == size
	}

	openEntry := func() (*cachedZip, error) {
		if isDir {
			pages, pageByKey, err := extractSortedDirPages(filePath)
			if err != nil {
				return nil, err
			}
			return &cachedZip{
				path:      filePath,
				isDir:     true,
				mtimeNs:   mtimeNs,
				size:      size,
				pages:     pages,
				pageByKey: pageByKey,
				lastUsed:  time.Now(),
			}, nil
		}
		rc, err := zip.OpenReader(filePath)
		if err != nil {
			return nil, fmt.Errorf("open cbz %q: %w", filePath, err)
		}
		pages, pageByKey := extractSortedPages(rc.File)
		return &cachedZip{
			path:      filePath,
			isDir:     false,
			mtimeNs:   mtimeNs,
			size:      size,
			rc:        rc,
			pages:     pages,
			pageByKey: pageByKey,
			lastUsed:  time.Now(),
		}, nil
	}

	for attempt := 0; attempt < 2; attempt++ {
		p.mu.Lock()
		if p.closed {
			p.mu.Unlock()
			return nil, ErrPoolClosed
		}
		if entry, ok := p.items[filePath]; ok {
			if matchesStat(entry) {
				entry.refs++
				entry.lastUsed = time.Now()
				p.lru.MoveToFront(entry.elem)
				p.mu.Unlock()
				return entry, nil
			}
			// File or folder changed on disk: evict stale entry.
			delete(p.items, filePath)
			entry.evicted = true
			if entry.elem != nil {
				p.lru.Remove(entry.elem)
				entry.elem = nil
			}
			if entry.refs == 0 {
				entry.closeHandle()
			}
		}
		p.evictExpiredLocked(time.Now())
		p.mu.Unlock()

		// Coalesce concurrent cold opens of the same archive.
		_, openErr := p.openSF.Do(filePath, func() (struct{}, error) {
			entry, err := openEntry()
			if err != nil {
				return struct{}{}, err
			}

			p.mu.Lock()
			if p.closed {
				p.mu.Unlock()
				entry.closeHandle()
				return struct{}{}, ErrPoolClosed
			}
			if existing, ok := p.items[filePath]; ok && matchesStat(existing) {
				existing.lastUsed = time.Now()
				p.lru.MoveToFront(existing.elem)
				p.mu.Unlock()
				entry.closeHandle()
				return struct{}{}, nil
			}
			if old, ok := p.items[filePath]; ok {
				delete(p.items, filePath)
				old.evicted = true
				if old.elem != nil {
					p.lru.Remove(old.elem)
					old.elem = nil
				}
				if old.refs == 0 {
					old.closeHandle()
				}
			}
			entry.elem = p.lru.PushFront(entry)
			p.items[filePath] = entry
			p.evictOverflowLocked()
			p.mu.Unlock()
			return struct{}{}, nil
		})
		if openErr != nil {
			return nil, openErr
		}
	}

	// Fallback if evicted between singleflight completion and re-acquire.
	p.mu.Lock()
	closed := p.closed
	p.mu.Unlock()
	if closed {
		return nil, ErrPoolClosed
	}
	entry, err := openEntry()
	if err != nil {
		return nil, err
	}
	entry.refs = 1
	entry.evicted = true // Close immediately on release
	return entry, nil
}

func (p *Pool) release(entry *cachedZip) {
	p.mu.Lock()
	defer p.mu.Unlock()
	entry.refs--
	if entry.refs <= 0 && entry.evicted {
		entry.closeHandle()
	}
}

func (p *Pool) evictOverflowLocked() {
	for p.lru.Len() > p.maxEntries {
		back := p.lru.Back()
		if back == nil {
			break
		}
		entry := back.Value.(*cachedZip)
		p.lru.Remove(back)
		entry.elem = nil
		delete(p.items, entry.path)
		entry.evicted = true
		if entry.refs == 0 {
			entry.closeHandle()
		}
	}
}

// EvictIdle closes and removes all unreferenced cached handles whose idle time exceeds idleTTL.
// Returns the number of handles closed.
func (p *Pool) EvictIdle() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.evictExpiredLocked(time.Now())
}

func (p *Pool) evictExpiredLocked(now time.Time) int {
	evicted := 0
	for elem := p.lru.Back(); elem != nil; {
		prev := elem.Prev()
		entry := elem.Value.(*cachedZip)
		if now.Sub(entry.lastUsed) < p.idleTTL {
			// LRU is ordered by lastUsed descending; all earlier entries are newer.
			break
		}
		if entry.refs == 0 {
			p.lru.Remove(elem)
			entry.elem = nil
			delete(p.items, entry.path)
			entry.evicted = true
			entry.closeHandle()
			evicted++
		}
		elem = prev
	}
	return evicted
}

// ListPages returns the sorted image page list for a CBZ archive.
func (p *Pool) ListPages(filePath string) ([]PageMeta, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, err
	}
	defer p.release(entry)

	out := make([]PageMeta, len(entry.pages))
	copy(out, entry.pages)
	return out, nil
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

// PageStream wraps an open ZIP entry reader and releases the LRU cache pin on Close.
type PageStream struct {
	rc          io.ReadCloser
	pool        *Pool
	entry       *cachedZip
	ContentType string
	Size        int64
	Path        string
	closed      atomic.Bool
}

func (s *PageStream) Read(b []byte) (int, error) {
	return s.rc.Read(b)
}

func (s *PageStream) Close() error {
	if !s.closed.CompareAndSwap(false, true) {
		return nil
	}
	err := s.rc.Close()
	s.pool.release(s.entry)
	return err
}

// OpenPage opens a specific page by its normalized path for zero-copy streaming.
func (p *Pool) OpenPage(filePath, pagePath string) (*PageStream, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, err
	}
	meta, ok := entry.pageByKey[pagePath]
	if !ok {
		// Also try trimmed leading slash.
		meta, ok = entry.pageByKey[strings.TrimPrefix(pagePath, "/")]
	}
	if !ok {
		p.release(entry)
		return nil, ErrPageNotFound
	}
	var (
		rc   io.ReadCloser
		size = meta.Size
	)
	if entry.isDir {
		f, openErr := os.Open(meta.filePath)
		if openErr != nil {
			p.release(entry)
			if errors.Is(openErr, os.ErrNotExist) {
				return nil, ErrPageNotFound
			}
			return nil, openErr
		}
		if st, statErr := f.Stat(); statErr == nil {
			size = st.Size()
		}
		rc = f
	} else {
		zrc, openErr := meta.zipFile.Open()
		if openErr != nil {
			p.release(entry)
			return nil, openErr
		}
		rc = zrc
	}
	return &PageStream{
		rc:          rc,
		pool:        p,
		entry:       entry,
		ContentType: meta.ContentType,
		Size:        size,
		Path:        meta.Path,
	}, nil
}

// ReadPageByIndex reads a 1-based page into a byte slice (reusing dst if large enough).
func (p *Pool) ReadPageByIndex(filePath string, pageIndex int, dst []byte) ([]byte, string, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, "", err
	}
	defer p.release(entry)

	if len(entry.pages) == 0 {
		return nil, "", ErrEmptyArchive
	}
	if pageIndex < 1 {
		pageIndex = 1
	}
	if pageIndex > len(entry.pages) {
		pageIndex = len(entry.pages)
	}
	meta := entry.pages[pageIndex-1]
	var (
		rc       io.ReadCloser
		pageSize = meta.Size
	)
	if entry.isDir {
		f, openErr := os.Open(meta.filePath)
		if openErr != nil {
			return nil, "", openErr
		}
		if st, statErr := f.Stat(); statErr == nil {
			pageSize = st.Size()
		}
		rc = f
	} else {
		zrc, openErr := meta.zipFile.Open()
		if openErr != nil {
			return nil, "", openErr
		}
		rc = zrc
	}
	defer rc.Close()

	// Pre-size buffer if uncompressed size is reasonable (<= 64MB), reusing dst directly.
	wantCap := int(pageSize)
	if wantCap > 0 && wantCap <= 64*1024*1024 {
		if cap(dst) < wantCap {
			dst = make([]byte, wantCap)
		} else {
			dst = dst[:wantCap]
		}
		n, readErr := io.ReadFull(rc, dst)
		if readErr == nil || errors.Is(readErr, io.EOF) || errors.Is(readErr, io.ErrUnexpectedEOF) {
			return dst[:n], meta.ContentType, nil
		}
		return nil, "", readErr
	}

	data, err := io.ReadAll(rc)
	if err != nil {
		return nil, "", err
	}
	return data, meta.ContentType, nil
}

func countImagePages(files []*zip.File) int {
	var sjisDec interface{ String(string) (string, error) }
	count := 0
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
		if clean == "" || strings.HasPrefix(clean, "__MACOSX/") {
			continue
		}
		base := path.Base(clean)
		if strings.HasPrefix(base, ".") || strings.EqualFold(base, "Thumbs.db") {
			continue
		}
		ext := strings.ToLower(path.Ext(base))
		if _, ok := supportedImageExts[ext]; ok {
			count++
		}
	}
	return count
}

func extractSortedPages(files []*zip.File) ([]PageMeta, map[string]*PageMeta) {
	type sortable struct {
		meta    PageMeta
		sortKey string
	}
	list := make([]sortable, 0, len(files))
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
		if clean == "" || strings.HasPrefix(clean, "__MACOSX/") {
			continue
		}
		base := path.Base(clean)
		if strings.HasPrefix(base, ".") || strings.EqualFold(base, "Thumbs.db") {
			continue
		}
		ext := strings.ToLower(path.Ext(base))
		ct, ok := supportedImageExts[ext]
		if !ok {
			continue
		}
		if ct == "" {
			ct = mime.TypeByExtension(ext)
		}
		list = append(list, sortable{
			meta: PageMeta{
				Path:        clean,
				ContentType: ct,
				Size:        int64(f.UncompressedSize64),
				zipFile:     f,
			},
			sortKey: model.NaturalSortKey(clean),
		})
	}

	sort.Slice(list, func(i, j int) bool {
		if list[i].sortKey != list[j].sortKey {
			return list[i].sortKey < list[j].sortKey
		}
		return list[i].meta.Path < list[j].meta.Path
	})

	pages := make([]PageMeta, len(list))
	byKey := make(map[string]*PageMeta, len(list))
	for i := range list {
		list[i].meta.Index = i + 1
		pages[i] = list[i].meta
		byKey[pages[i].Path] = &pages[i]
	}
	return pages, byKey
}
