package archive

import (
	"archive/zip"
	"container/list"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"nana/internal/singleflight"
)

const (
	maxReadPageBytes int64 = 64 * 1024 * 1024
	dirValidateTTL         = 5 * time.Second
)

// ErrPageTooLarge is returned when a page entry exceeds maxReadPageBytes.
var ErrPageTooLarge = errors.New("archive page exceeds max allowed size")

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
	path           string
	isDir          bool
	mtimeNs        int64
	dirMtimeNs     int64
	dirValidatedAt time.Time
	size           int64
	rc             *zip.ReadCloser
	pages          []PageMeta
	refs           int
	evicted        bool
	lastUsed       time.Time
	elem           *list.Element
}

func (c *cachedZip) closeHandle() {
	if c.rc != nil {
		_ = c.rc.Close()
	}
}

func (c *cachedZip) openPageReader(meta *PageMeta) (io.ReadCloser, int64, error) {
	if c.isDir {
		f, err := os.Open(meta.filePath)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil, 0, ErrPageNotFound
			}
			return nil, 0, err
		}
		size := meta.Size
		if st, statErr := f.Stat(); statErr == nil {
			size = st.Size()
		}
		return f, size, nil
	}
	rc, err := meta.zipFile.Open()
	if err != nil {
		return nil, 0, err
	}
	return rc, meta.Size, nil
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

func closeHandles(handles []*zip.ReadCloser) {
	for _, rc := range handles {
		_ = rc.Close()
	}
}

func (p *Pool) evictEntryLocked(entry *cachedZip) *zip.ReadCloser {
	delete(p.items, entry.path)
	entry.evicted = true
	if entry.elem != nil {
		p.lru.Remove(entry.elem)
		entry.elem = nil
	}
	if entry.refs == 0 && entry.rc != nil {
		return entry.rc
	}
	return nil
}

// Close closes all cached ZIP handles that are not currently pinned by active streams.
func (p *Pool) Close() {
	var toClose []*zip.ReadCloser
	p.mu.Lock()
	p.closed = true
	for _, entry := range p.items {
		if rc := p.evictEntryLocked(entry); rc != nil {
			toClose = append(toClose, rc)
		}
	}
	p.mu.Unlock()
	closeHandles(toClose)
}

// Invalidate removes a path from the cache (e.g. after file modification or deletion).
func (p *Pool) Invalidate(filePath string) {
	key := filepath.Clean(filePath)
	var rc *zip.ReadCloser
	p.mu.Lock()
	if entry, ok := p.items[key]; ok {
		rc = p.evictEntryLocked(entry)
	}
	p.mu.Unlock()
	if rc != nil {
		_ = rc.Close()
	}
}

func (p *Pool) acquire(filePath string) (*cachedZip, error) {
	key := filepath.Clean(filePath)
	st, err := os.Stat(key)
	if err != nil {
		return nil, err
	}
	isDir := st.IsDir()
	rawMtimeNs := st.ModTime().UnixNano()
	mtimeNs := rawMtimeNs
	size := st.Size()

	// Fast path for cached image folders: avoid O(P) ReadDir+lstat on every page request
	// when the directory's own mtime is unchanged within dirValidateTTL.
	if isDir {
		now := time.Now()
		p.mu.Lock()
		if p.closed {
			p.mu.Unlock()
			return nil, ErrPoolClosed
		}
		if entry, ok := p.items[key]; ok && entry.isDir && entry.dirMtimeNs == rawMtimeNs && now.Sub(entry.dirValidatedAt) < dirValidateTTL {
			entry.refs++
			entry.lastUsed = now
			p.lru.MoveToFront(entry.elem)
			p.mu.Unlock()
			return entry, nil
		}
		p.mu.Unlock()

		if effMtime, err := dirEffectiveMtimeNs(key, st); err == nil {
			mtimeNs = effMtime
		}
	}

	matchesStat := func(e *cachedZip) bool {
		if e.isDir != isDir || e.mtimeNs != mtimeNs {
			return false
		}
		return isDir || e.size == size
	}

	openEntry := func() (*cachedZip, error) {
		now := time.Now()
		if isDir {
			pages, err := extractSortedDirPages(key)
			if err != nil {
				return nil, err
			}
			return &cachedZip{
				path:           key,
				isDir:          true,
				mtimeNs:        mtimeNs,
				dirMtimeNs:     rawMtimeNs,
				dirValidatedAt: now,
				size:           size,
				pages:          pages,
				lastUsed:       now,
			}, nil
		}
		rc, err := zip.OpenReader(key)
		if err != nil {
			return nil, fmt.Errorf("open cbz %q: %w", key, err)
		}
		pages := extractSortedPages(rc.File)
		return &cachedZip{
			path:     key,
			isDir:    false,
			mtimeNs:  mtimeNs,
			size:     size,
			rc:       rc,
			pages:    pages,
			lastUsed: now,
		}, nil
	}

	for attempt := 0; attempt < 2; attempt++ {
		var toClose []*zip.ReadCloser
		p.mu.Lock()
		if p.closed {
			p.mu.Unlock()
			return nil, ErrPoolClosed
		}
		if entry, ok := p.items[key]; ok {
			if matchesStat(entry) {
				now := time.Now()
				if isDir {
					entry.dirMtimeNs = rawMtimeNs
					entry.dirValidatedAt = now
				}
				entry.refs++
				entry.lastUsed = now
				p.lru.MoveToFront(entry.elem)
				p.mu.Unlock()
				return entry, nil
			}
			if rc := p.evictEntryLocked(entry); rc != nil {
				toClose = append(toClose, rc)
			}
		}
		_, expired := p.evictExpiredLocked(time.Now())
		toClose = append(toClose, expired...)
		p.mu.Unlock()
		closeHandles(toClose)

		_, openErr := p.openSF.Do(key, func() (struct{}, error) {
			entry, err := openEntry()
			if err != nil {
				return struct{}{}, err
			}

			var closeList []*zip.ReadCloser
			p.mu.Lock()
			if p.closed {
				p.mu.Unlock()
				entry.closeHandle()
				return struct{}{}, ErrPoolClosed
			}
			if existing, ok := p.items[key]; ok && matchesStat(existing) {
				now := time.Now()
				if isDir {
					existing.dirMtimeNs = rawMtimeNs
					existing.dirValidatedAt = now
				}
				existing.lastUsed = now
				p.lru.MoveToFront(existing.elem)
				p.mu.Unlock()
				entry.closeHandle()
				return struct{}{}, nil
			}
			if old, ok := p.items[key]; ok {
				if rc := p.evictEntryLocked(old); rc != nil {
					closeList = append(closeList, rc)
				}
			}
			entry.elem = p.lru.PushFront(entry)
			p.items[key] = entry
			closeList = append(closeList, p.evictOverflowLocked()...)
			p.mu.Unlock()
			closeHandles(closeList)
			return struct{}{}, nil
		})
		if openErr != nil {
			return nil, openErr
		}
	}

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
	entry.evicted = true
	return entry, nil
}

func (p *Pool) release(entry *cachedZip) {
	var rc *zip.ReadCloser
	p.mu.Lock()
	entry.refs--
	if entry.refs <= 0 && entry.evicted && entry.rc != nil {
		rc = entry.rc
	}
	p.mu.Unlock()
	if rc != nil {
		_ = rc.Close()
	}
}

// evictOverflowLocked evicts unpinned entries from the tail of the LRU so actively
// streaming handles are never dropped from p.items and re-opened in duplicate.
func (p *Pool) evictOverflowLocked() []*zip.ReadCloser {
	var toClose []*zip.ReadCloser
	for elem := p.lru.Back(); elem != nil && p.lru.Len() > p.maxEntries; {
		prev := elem.Prev()
		entry := elem.Value.(*cachedZip)
		if entry.refs == 0 {
			if rc := p.evictEntryLocked(entry); rc != nil {
				toClose = append(toClose, rc)
			}
		}
		elem = prev
	}
	return toClose
}

// EvictIdle closes and removes all unreferenced cached handles whose idle time exceeds idleTTL.
func (p *Pool) EvictIdle() int {
	p.mu.Lock()
	evicted, toClose := p.evictExpiredLocked(time.Now())
	p.mu.Unlock()
	closeHandles(toClose)
	return evicted
}

func (p *Pool) evictExpiredLocked(now time.Time) (int, []*zip.ReadCloser) {
	evicted := 0
	var toClose []*zip.ReadCloser
	for elem := p.lru.Back(); elem != nil; {
		prev := elem.Prev()
		entry := elem.Value.(*cachedZip)
		if now.Sub(entry.lastUsed) < p.idleTTL {
			break
		}
		if entry.refs == 0 {
			if rc := p.evictEntryLocked(entry); rc != nil {
				toClose = append(toClose, rc)
			}
			evicted++
		}
		elem = prev
	}
	return evicted, toClose
}

// ListPages returns the sorted image page list without retaining *zip.File pointers.
func (p *Pool) ListPages(filePath string) ([]PageMeta, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, err
	}
	defer p.release(entry)

	out := make([]PageMeta, len(entry.pages))
	copy(out, entry.pages)
	for i := range out {
		out[i].zipFile = nil
	}
	return out, nil
}

// PageStream wraps an open page reader and releases the LRU cache pin on Close.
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

// OpenPageByIndex opens a page by its 1-based sorted index for zero-copy streaming.
func (p *Pool) OpenPageByIndex(filePath string, index int) (*PageStream, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, err
	}
	if index < 1 || index > len(entry.pages) {
		p.release(entry)
		return nil, ErrPageNotFound
	}
	meta := &entry.pages[index-1]
	rc, size, err := entry.openPageReader(meta)
	if err != nil {
		p.release(entry)
		return nil, err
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

// ReadPageByIndex reads a 1-based page strictly; out-of-bounds indices return ErrPageNotFound.
func (p *Pool) ReadPageByIndex(filePath string, pageIndex int, dst []byte) ([]byte, PageMeta, error) {
	return p.readPageByIndex(filePath, pageIndex, dst, false)
}

// ReadPageByIndexClamped reads a 1-based page clamping out-of-bounds indices (used only for cover thumbs).
func (p *Pool) ReadPageByIndexClamped(filePath string, pageIndex int, dst []byte) ([]byte, PageMeta, error) {
	return p.readPageByIndex(filePath, pageIndex, dst, true)
}

func (p *Pool) readPageByIndex(filePath string, pageIndex int, dst []byte, clamp bool) ([]byte, PageMeta, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, PageMeta{}, err
	}
	defer p.release(entry)

	if len(entry.pages) == 0 {
		return nil, PageMeta{}, ErrEmptyArchive
	}
	if clamp {
		if pageIndex < 1 {
			pageIndex = 1
		}
		if pageIndex > len(entry.pages) {
			pageIndex = len(entry.pages)
		}
	} else if pageIndex < 1 || pageIndex > len(entry.pages) {
		return nil, PageMeta{}, ErrPageNotFound
	}

	meta := &entry.pages[pageIndex-1]
	rc, pageSize, err := entry.openPageReader(meta)
	if err != nil {
		return nil, PageMeta{}, err
	}
	defer rc.Close()

	if pageSize > maxReadPageBytes {
		return nil, PageMeta{}, ErrPageTooLarge
	}

	lr := io.LimitReader(rc, maxReadPageBytes+1)
	if pageSize > 0 {
		wantCap := int(pageSize)
		if cap(dst) < wantCap {
			dst = make([]byte, 0, wantCap)
		} else {
			dst = dst[:0]
		}
	} else {
		dst = dst[:0]
	}

	// Read until true io.EOF so archive/zip completes CRC32 verification and surfaces truncation.
	var chunk [32 * 1024]byte
	for {
		n, readErr := lr.Read(chunk[:])
		if n > 0 {
			if int64(len(dst))+int64(n) > maxReadPageBytes {
				return nil, PageMeta{}, ErrPageTooLarge
			}
			dst = append(dst, chunk[:n]...)
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			return nil, PageMeta{}, readErr
		}
	}
	if !entry.isDir && pageSize > 0 && int64(len(dst)) != pageSize {
		return nil, PageMeta{}, io.ErrUnexpectedEOF
	}
	outMeta := *meta
	outMeta.zipFile = nil
	return dst, outMeta, nil
}
