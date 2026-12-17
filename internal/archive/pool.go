package archive

import (
	"archive/zip"
	"container/list"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nana/internal/singleflight"
)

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

func (p *Pool) evictEntryLocked(entry *cachedZip) {
	delete(p.items, entry.path)
	entry.evicted = true
	if entry.elem != nil {
		p.lru.Remove(entry.elem)
		entry.elem = nil
	}
	if entry.refs == 0 {
		entry.closeHandle()
	}
}

// Close closes all cached ZIP handles that are not currently pinned by active streams.
func (p *Pool) Close() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.closed = true
	for _, entry := range p.items {
		p.evictEntryLocked(entry)
	}
}

// Invalidate removes a path from the cache (e.g. after file modification or deletion).
func (p *Pool) Invalidate(filePath string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if entry, ok := p.items[filePath]; ok {
		p.evictEntryLocked(entry)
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
	if isDir {
		if effMtime, err := dirEffectiveMtimeNs(filePath, st); err == nil {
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
			p.evictEntryLocked(entry)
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
				p.evictEntryLocked(old)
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
		p.evictEntryLocked(back.Value.(*cachedZip))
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
			p.evictEntryLocked(entry)
			evicted++
		}
		elem = prev
	}
	return evicted
}

// ListPages returns the sorted image page list for a CBZ archive or image folder.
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

// OpenPage opens a specific page by its normalized path for zero-copy streaming.
func (p *Pool) OpenPage(filePath, pagePath string) (*PageStream, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, err
	}
	meta, ok := entry.pageByKey[pagePath]
	if !ok {
		meta, ok = entry.pageByKey[strings.TrimPrefix(pagePath, "/")]
	}
	if !ok {
		p.release(entry)
		return nil, ErrPageNotFound
	}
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

// OpenPageByIndex opens a page by its 1-based sorted index for zero-copy streaming.
// Unlike ReadPageByIndex it never buffers the page in memory, and unlike OpenPage
// it addresses pages positionally, so duplicate entry paths remain reachable.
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

// ReadPageByIndex reads a 1-based page into a byte slice (reusing dst if large enough).
func (p *Pool) ReadPageByIndex(filePath string, pageIndex int, dst []byte) ([]byte, PageMeta, error) {
	entry, err := p.acquire(filePath)
	if err != nil {
		return nil, PageMeta{}, err
	}
	defer p.release(entry)

	if len(entry.pages) == 0 {
		return nil, PageMeta{}, ErrEmptyArchive
	}
	if pageIndex < 1 {
		pageIndex = 1
	}
	if pageIndex > len(entry.pages) {
		pageIndex = len(entry.pages)
	}
	meta := &entry.pages[pageIndex-1]
	rc, pageSize, err := entry.openPageReader(meta)
	if err != nil {
		return nil, PageMeta{}, err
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
		if errors.Is(readErr, io.EOF) || errors.Is(readErr, io.ErrUnexpectedEOF) {
			return dst[:n], *meta, nil
		}
		if readErr != nil {
			return nil, PageMeta{}, readErr
		}
		// Guard against streams longer than reported size (e.g. malformed ZIP header or grown file).
		var extra [1]byte
		en, err := rc.Read(extra[:])
		if en == 0 && (err == nil || errors.Is(err, io.EOF)) {
			return dst[:n], *meta, nil
		}
		if err != nil && !errors.Is(err, io.EOF) {
			return nil, PageMeta{}, err
		}
		out := make([]byte, n+en)
		copy(out, dst[:n])
		copy(out[n:], extra[:en])
		rest, err := io.ReadAll(rc)
		if err != nil {
			return nil, PageMeta{}, err
		}
		return append(out, rest...), *meta, nil
	}

	data, err := io.ReadAll(rc)
	if err != nil {
		return nil, PageMeta{}, err
	}
	return data, *meta, nil
}
