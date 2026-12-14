package thumb

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io/fs"
	"os"
	"path/filepath"
	"runtime/debug"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kolesa-team/go-webp/v2/decoder"
	"github.com/kolesa-team/go-webp/v2/encoder"
	"github.com/kolesa-team/go-webp/v2/webp"

	"nana/internal/archive"
	"nana/internal/singleflight"
)

const (
	CoverMaxWidth = 400
	PageMaxWidth  = 240
	CoverQuality  = 80
	PageQuality   = 72

	maxPooledSrcBytes = 4 * 1024 * 1024
	maxPooledThumbPix = 4 * 1024 * 1024
	maxPooledOutBytes = 512 * 1024
	pageTouchInterval = time.Hour

	largeImagePixels  = 4_000_000        // >4MP (~16MB RGBA) decodes serialized to bound peak RSS
	idleFreeThreshold = 16 * 1024 * 1024 // >=16MiB decoded pixel volume schedules idle OS memory release
	idleFreeDelay     = 3 * time.Second  // quiet window before debug.FreeOSMemory()
	webpEncodeMethod  = 2                // ~2x faster than method 4 with ~2.5% size difference
	sfGenTimeout      = 60 * time.Second // detached per-generation timeout inside singleflight
)

// ErrUnsupportedFormat indicates an image format that cannot be decoded into a thumbnail.
var ErrUnsupportedFormat = errors.New("unsupported image format for thumbnail")

// Manager handles cover (persistent) and page (LRU) WebP thumbnail generation and caching.
type Manager struct {
	thumbDir       string
	coversDir      string
	pagesDir       string
	pageCacheLimit int64
	pool           *archive.Pool
	sem            chan struct{}
	largeImgMu     sync.Mutex
	bufPool        sync.Pool
	sf             singleflight.Group[string, string]
	createdDirs    sync.Map
	pageWrites     atomic.Int64
	pruning        atomic.Bool

	memMu         sync.Mutex
	activeJobs    int
	dirtyBytes    int64
	freeTimer     *time.Timer
	closed        bool
	idleFreeDelay time.Duration
	freeOSMemFn   func()

	bgCtx    context.Context
	bgCancel context.CancelFunc
	bgWG     sync.WaitGroup
}

type workerBuf struct {
	src   []byte
	thumb *image.NRGBA
	out   bytes.Buffer
}

// NewManager creates a thumbnail manager backed by the given archive pool.
func NewManager(thumbDir string, workers int, pageCacheMaxMB int64, pool *archive.Pool) (*Manager, error) {
	if workers < 1 {
		workers = 2
	}
	if pageCacheMaxMB < 32 {
		pageCacheMaxMB = 256
	}
	coversDir := filepath.Join(thumbDir, "covers")
	pagesDir := filepath.Join(thumbDir, "pages")
	if err := os.MkdirAll(coversDir, 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(pagesDir, 0o755); err != nil {
		return nil, err
	}
	bgCtx, bgCancel := context.WithCancel(context.Background())
	m := &Manager{
		thumbDir:       thumbDir,
		coversDir:      coversDir,
		pagesDir:       pagesDir,
		pageCacheLimit: pageCacheMaxMB * 1024 * 1024,
		pool:           pool,
		sem:            make(chan struct{}, workers),
		idleFreeDelay:  idleFreeDelay,
		freeOSMemFn:    debug.FreeOSMemory,
		bgCtx:          bgCtx,
		bgCancel:       bgCancel,
	}
	m.bufPool.New = func() any {
		wb := &workerBuf{
			src:   make([]byte, 0, 1*1024*1024),
			thumb: image.NewNRGBA(image.Rect(0, 0, CoverMaxWidth, CoverMaxWidth*2)),
		}
		wb.out.Grow(24 * 1024)
		return wb
	}
	return m, nil
}

// ReleaseMemory immediately returns idle Go heap pages accumulated by thumbnail
// decoding back to the OS (e.g. after batch regeneration or manual cache clear).
func (m *Manager) ReleaseMemory() {
	m.memMu.Lock()
	if m.freeTimer != nil {
		m.freeTimer.Stop()
		m.freeTimer = nil
	}
	m.dirtyBytes = 0
	fn := m.freeOSMemFn
	m.memMu.Unlock()
	if fn != nil {
		fn()
	}
}

// Close stops any pending idle memory-release timer and drains background cache pruning.
func (m *Manager) Close() {
	m.memMu.Lock()
	m.closed = true
	if m.freeTimer != nil {
		m.freeTimer.Stop()
		m.freeTimer = nil
	}
	m.memMu.Unlock()
	if m.bgCancel != nil {
		m.bgCancel()
	}
	m.bgWG.Wait()
}

func (m *Manager) beginGen() {
	m.memMu.Lock()
	m.activeJobs++
	if m.freeTimer != nil {
		m.freeTimer.Stop()
		m.freeTimer = nil
	}
	m.memMu.Unlock()
}

func (m *Manager) endGen(decodedEst int64) {
	m.memMu.Lock()
	m.activeJobs--
	m.dirtyBytes += decodedEst
	if !m.closed && m.activeJobs == 0 && m.dirtyBytes >= idleFreeThreshold {
		delay := m.idleFreeDelay
		if delay <= 0 {
			delay = idleFreeDelay
		}
		if m.freeTimer != nil {
			m.freeTimer.Stop()
		}
		m.freeTimer = time.AfterFunc(delay, m.onIdleFreeTimer)
	}
	m.memMu.Unlock()
}

func (m *Manager) onIdleFreeTimer() {
	m.memMu.Lock()
	if m.closed || m.activeJobs > 0 || m.dirtyBytes == 0 {
		m.memMu.Unlock()
		return
	}
	m.dirtyBytes = 0
	m.freeTimer = nil
	fn := m.freeOSMemFn
	m.memMu.Unlock()
	if fn != nil {
		fn()
	}
}

// CoverPath returns the persistent WebP path for an archive cover thumbnail.
func (m *Manager) CoverPath(publicID string) string {
	prefix := "00"
	if len(publicID) >= 2 {
		prefix = publicID[:2]
	}
	return filepath.Join(m.coversDir, prefix, publicID+".webp")
}

// PageThumbPath returns the cached WebP path for a specific 1-based page thumbnail.
func (m *Manager) PageThumbPath(publicID string, page int) string {
	prefix := "00"
	if len(publicID) >= 2 {
		prefix = publicID[:2]
	}
	return filepath.Join(m.pagesDir, prefix, fmt.Sprintf("%s_p%d.webp", publicID, page))
}

// CoverExists checks if the cover thumbnail file already exists on disk.
func (m *Manager) CoverExists(publicID string) bool {
	st, err := os.Stat(m.CoverPath(publicID))
	return err == nil && st.Size() > 0
}

// RemoveArchiveThumbs deletes cover and cached page thumbnails for a removed archive.
func (m *Manager) RemoveArchiveThumbs(publicID string) {
	_ = os.Remove(m.CoverPath(publicID))
	prefix := "00"
	if len(publicID) >= 2 {
		prefix = publicID[:2]
	}
	pattern := filepath.Join(m.pagesDir, prefix, publicID+"_p*.webp")
	if matches, err := filepath.Glob(pattern); err == nil {
		for _, p := range matches {
			_ = os.Remove(p)
		}
	}
}

// EnsureCover ensures the persistent cover thumbnail exists and returns its path and short hash.
func (m *Manager) EnsureCover(ctx context.Context, publicID, absCBZPath string, page int, force, isBatch bool) (string, string, error) {
	if page < 1 {
		page = 1
	}
	dstPath := m.CoverPath(publicID)
	if !force {
		if st, err := os.Stat(dstPath); err == nil && st.Size() > 0 {
			return dstPath, "", nil
		}
	}

	if err := ctx.Err(); err != nil {
		return "", "", err
	}
	key := fmt.Sprintf("cover:%s:%d:%t", publicID, page, force)
	hash, err := m.sf.Do(key, func() (string, error) {
		if !force {
			if st, err := os.Stat(dstPath); err == nil && st.Size() > 0 {
				return "", nil
			}
		}
		// Decouple shared singleflight work from any single caller's cancellation so one
		// client disconnecting never poisons coalesced waiters, while Close() still cancels it.
		genCtx, cancel := context.WithTimeout(m.bgCtx, sfGenTimeout)
		defer cancel()
		return m.generateAndWrite(genCtx, absCBZPath, page, dstPath, CoverMaxWidth, CoverQuality, isBatch)
	})
	if err != nil {
		return "", "", err
	}
	return dstPath, hash, nil
}

// EnsurePageThumb ensures a specific page thumbnail exists in the LRU page cache.
func (m *Manager) EnsurePageThumb(ctx context.Context, publicID, absCBZPath string, page int, force bool) (string, error) {
	if page < 1 {
		page = 1
	}
	dstPath := m.PageThumbPath(publicID, page)
	if !force {
		if st, err := os.Stat(dstPath); err == nil && st.Size() > 0 {
			if time.Since(st.ModTime()) > pageTouchInterval {
				now := time.Now()
				_ = os.Chtimes(dstPath, now, now)
			}
			return dstPath, nil
		}
	}

	if err := ctx.Err(); err != nil {
		return "", err
	}
	key := fmt.Sprintf("page:%s:%d:%t", publicID, page, force)
	_, err := m.sf.Do(key, func() (string, error) {
		if !force {
			if st, err := os.Stat(dstPath); err == nil && st.Size() > 0 {
				return "", nil
			}
		}
		genCtx, cancel := context.WithTimeout(m.bgCtx, sfGenTimeout)
		defer cancel()
		_, err := m.generateAndWrite(genCtx, absCBZPath, page, dstPath, PageMaxWidth, PageQuality, false)
		if err == nil {
			if m.pageWrites.Add(1)%128 == 0 {
				m.schedulePrunePageCache()
			}
		}
		return "", err
	})
	if err != nil {
		return "", err
	}
	return dstPath, nil
}

func (m *Manager) putWorkerBuf(wb *workerBuf) {
	if cap(wb.src) > maxPooledSrcBytes {
		wb.src = nil
	} else {
		wb.src = wb.src[:0]
	}
	if wb.thumb != nil && cap(wb.thumb.Pix) > maxPooledThumbPix {
		wb.thumb = nil
	}
	if wb.out.Cap() > maxPooledOutBytes {
		wb.out = bytes.Buffer{}
	} else {
		wb.out.Reset()
	}
	m.bufPool.Put(wb)
}

func (m *Manager) generateAndWrite(ctx context.Context, absCBZPath string, page int, dstPath string, maxWidth int, quality float32, _ bool) (string, error) {
	select {
	case m.sem <- struct{}{}:
		defer func() { <-m.sem }()
	case <-ctx.Done():
		return "", ctx.Err()
	}

	m.beginGen()
	var decodedEst int64
	defer func() { m.endGen(decodedEst) }()

	wb := m.bufPool.Get().(*workerBuf)
	defer m.putWorkerBuf(wb)

	raw, _, err := m.pool.ReadPageByIndex(absCBZPath, page, wb.src)
	if err != nil {
		return "", err
	}
	// Track enlarged slice so putWorkerBuf can retain or release based on cap limit.
	wb.src = raw

	resized, est, err := m.decodeAndResize(ctx, raw, maxWidth, wb)
	decodedEst = est
	if cap(raw) > maxPooledSrcBytes {
		// Drop oversized encoded source buffer before WebP encoding to lower peak heap.
		wb.src = nil
	}
	raw = nil
	if err != nil {
		return "", err
	}

	wb.out.Reset()
	if err := encodeWebP(ctx, &wb.out, resized, quality); err != nil {
		return "", fmt.Errorf("encode webp: %w", err)
	}

	data := wb.out.Bytes()
	if err := m.writeFileAtomic(dstPath, data); err != nil {
		return "", err
	}

	sum := sha1.Sum(data)
	return hex.EncodeToString(sum[:8]), nil
}

func encodeWebP(ctx context.Context, dst *bytes.Buffer, src image.Image, quality float32) error {
	encOpts, err := encoder.NewLossyEncoderOptions(encoder.PresetDrawing, quality)
	if err != nil {
		return err
	}
	encOpts.Method = webpEncodeMethod
	encOpts.LowMemory = true
	encOpts.ThreadLevel = false

	enc, err := encoder.NewEncoder(src, encOpts)
	if err != nil {
		return err
	}
	defer enc.Release()
	return enc.EncodeContext(ctx, dst)
}

func isWebPHeader(data []byte) bool {
	return len(data) >= 12 &&
		data[0] == 'R' && data[1] == 'I' && data[2] == 'F' && data[3] == 'F' &&
		data[8] == 'W' && data[9] == 'E' && data[10] == 'B' && data[11] == 'P'
}

func targetDimensions(srcW, srcH, maxWidth int) (int, int) {
	if srcW <= 0 || srcH <= 0 {
		return maxWidth, maxWidth
	}
	if srcW <= maxWidth {
		return srcW, srcH
	}
	dstW := maxWidth
	dstH := max(1, (srcH*dstW+srcW/2)/srcW)
	return dstW, dstH
}

func ensureNRGBABuf(wb *workerBuf, w, h int) *image.NRGBA {
	need := w * h * 4
	if wb.thumb == nil || cap(wb.thumb.Pix) < need {
		wb.thumb = image.NewNRGBA(image.Rect(0, 0, w, h))
		return wb.thumb
	}
	wb.thumb.Pix = wb.thumb.Pix[:need]
	wb.thumb.Stride = w * 4
	wb.thumb.Rect = image.Rect(0, 0, w, h)
	return wb.thumb
}

func (m *Manager) decodeAndResize(ctx context.Context, raw []byte, maxWidth int, wb *workerBuf) (image.Image, int64, error) {
	// Fast path for WebP: decode with on-the-fly scaling straight into reusable buffer (no full-res allocation).
	if isWebPHeader(raw) {
		feats, err := webp.GetFeatures(bytes.NewReader(raw))
		if err == nil && feats.Width > 0 && feats.Height > 0 {
			dstW, dstH := targetDimensions(feats.Width, feats.Height, maxWidth)
			opts := &decoder.Options{
				UseThreads: false,
			}
			if dstW < feats.Width || dstH < feats.Height {
				opts.Scale = image.Rect(0, 0, dstW, dstH)
			}
			dst := ensureNRGBABuf(wb, dstW, dstH)
			est := int64(dstW) * int64(dstH) * 4
			dec, err := decoder.NewDecoderBytes(raw, opts)
			if err == nil {
				img, decErr := dec.DecodeInto(dst)
				if decErr == nil {
					return img, est, nil
				}
			}
			// Fallback to generic WebP decode if DecodeInto had an edge-case mismatch.
			if img, decErr := webp.DecodeContext(ctx, bytes.NewReader(raw), opts); decErr == nil {
				return img, est, nil
			}
		}
	}

	// Peek dimensions cheaply; serialize very large (>4MP) decodes so concurrent workers
	// cannot multiply full-resolution pixel allocations.
	cfg, _, cfgErr := image.DecodeConfig(bytes.NewReader(raw))
	isLarge := cfgErr == nil && int64(cfg.Width)*int64(cfg.Height) > largeImagePixels
	if isLarge {
		m.largeImgMu.Lock()
		defer m.largeImgMu.Unlock()
	}

	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, 0, fmt.Errorf("%w: %v", ErrUnsupportedFormat, err)
	}

	sb := src.Bounds()
	est := int64(sb.Dx()) * int64(sb.Dy()) * 4
	dstW, dstH := targetDimensions(sb.Dx(), sb.Dy(), maxWidth)
	if dstW == sb.Dx() && dstH == sb.Dy() {
		return src, est, nil
	}

	dst := ensureNRGBABuf(wb, dstW, dstH)
	downscaleImage(dst, src)
	return dst, est, nil
}

func (m *Manager) ensureDir(dir string) error {
	if _, ok := m.createdDirs.Load(dir); ok {
		return nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	m.createdDirs.Store(dir, struct{}{})
	return nil
}

func (m *Manager) writeFileAtomic(dstPath string, data []byte) error {
	dir := filepath.Dir(dstPath)
	if err := m.ensureDir(dir); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".thumb-*.tmp")
	if err != nil && errors.Is(err, os.ErrNotExist) {
		m.createdDirs.Delete(dir)
		if mkErr := m.ensureDir(dir); mkErr != nil {
			return mkErr
		}
		tmp, err = os.CreateTemp(dir, ".thumb-*.tmp")
	}
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, dstPath); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

func (m *Manager) schedulePrunePageCache() {
	m.memMu.Lock()
	if m.closed {
		m.memMu.Unlock()
		return
	}
	m.bgWG.Add(1)
	m.memMu.Unlock()
	go func() {
		defer m.bgWG.Done()
		m.prunePageCache()
	}()
}

func (m *Manager) prunePageCache() {
	if !m.pruning.CompareAndSwap(false, true) {
		return
	}
	defer m.pruning.Store(false)

	type fileEntry struct {
		path  string
		size  int64
		mtime time.Time
	}
	var entries []fileEntry
	var total int64

	_ = filepath.WalkDir(m.pagesDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		sz := info.Size()
		total += sz
		entries = append(entries, fileEntry{path: p, size: sz, mtime: info.ModTime()})
		return nil
	})

	if total <= m.pageCacheLimit {
		return
	}

	// Evict oldest files down to 80% of limit.
	target := (m.pageCacheLimit * 8) / 10
	sort.Slice(entries, func(i, j int) bool {
		return entries[i].mtime.Before(entries[j].mtime)
	})
	for _, e := range entries {
		if total <= target {
			break
		}
		if os.Remove(e.path) == nil {
			total -= e.size
		}
	}
}
