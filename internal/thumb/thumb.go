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
	"os"
	"path/filepath"
	"runtime/debug"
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
	coversDir      string
	pagesDir       string
	pageCacheLimit int64
	pool           *archive.Pool
	sem            chan struct{}
	largeImgMu     sync.Mutex
	coverLocks     [64]sync.Mutex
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

func (m *Manager) coverLockFor(publicID string) *sync.Mutex {
	var h uint32 = 2166136261
	for i := 0; i < len(publicID); i++ {
		h ^= uint32(publicID[i])
		h *= 16777619
	}
	return &m.coverLocks[h%uint32(len(m.coverLocks))]
}

// EnsureCover ensures the persistent cover thumbnail exists and returns its path and short hash.
func (m *Manager) EnsureCover(ctx context.Context, publicID, absCBZPath string, page int, force bool) (string, string, error) {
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
		mu := m.coverLockFor(publicID)
		mu.Lock()
		defer mu.Unlock()

		if !force {
			if st, err := os.Stat(dstPath); err == nil && st.Size() > 0 {
				return "", nil
			}
		}
		// Decouple shared singleflight work from any single caller's cancellation so one
		// client disconnecting never poisons coalesced waiters, while Close() still cancels it.
		genCtx, cancel := context.WithTimeout(m.bgCtx, sfGenTimeout)
		defer cancel()
		return m.generateAndWrite(genCtx, absCBZPath, page, dstPath, CoverMaxWidth, CoverQuality)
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
		_, err := m.generateAndWrite(genCtx, absCBZPath, page, dstPath, PageMaxWidth, PageQuality)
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

func (m *Manager) generateAndWrite(ctx context.Context, absCBZPath string, page int, dstPath string, maxWidth int, quality float32) (string, error) {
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
	wb.src = raw

	resized, est, err := m.decodeAndResize(ctx, raw, maxWidth, wb)
	decodedEst = est
	if cap(raw) > maxPooledSrcBytes {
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
	// Fast path for WebP: decode with on-the-fly scaling straight into reusable buffer.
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
