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
	_ "golang.org/x/image/bmp"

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

	largeImagePixels     = 4_000_000        // >4MP (~16MB RGBA) decodes serialized to bound peak RSS
	maxDecodedPixels     = 64_000_000       // >64MP rejected before full decode to prevent decompression bombs
	maxWebPDimension     = 16383            // WebP hard maximum width/height in pixels
	pruneMinIntervalSec  = 60               // avoid thrashing HDD with back-to-back page cache walks
	idleFreeThreshold    = 16 * 1024 * 1024 // >=16MiB decoded pixel volume schedules idle OS memory release
	idleFreeDelay        = 3 * time.Second  // quiet window before debug.FreeOSMemory()
	webpEncodeMethod     = 2                // ~2x faster than method 4 with ~2.5% size difference
	sfGenTimeout         = 60 * time.Second // detached per-generation timeout inside singleflight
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
	createdDirs        sync.Map
	pageWrites         atomic.Int64
	estimatedPageBytes atomic.Int64
	lastPruneUnix      atomic.Int64
	pruning            atomic.Bool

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
	m.estimatedPageBytes.Store(-1)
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
	if !thumbPublicIDPattern.MatchString(publicID) {
		return "", "", fmt.Errorf("invalid archive id: %q", publicID)
	}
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
		genCtx, cancel := context.WithTimeout(m.bgCtx, sfGenTimeout)
		defer cancel()
		return m.generateAndWrite(genCtx, publicID, absCBZPath, page, dstPath, CoverMaxWidth, CoverQuality, true, force)
	})
	if err != nil {
		return "", "", err
	}
	return dstPath, hash, nil
}

// EnsurePageThumb ensures a specific page thumbnail exists in the LRU page cache.
func (m *Manager) EnsurePageThumb(ctx context.Context, publicID, absCBZPath string, page int, force bool) (string, error) {
	if !thumbPublicIDPattern.MatchString(publicID) {
		return "", fmt.Errorf("invalid archive id: %q", publicID)
	}
	if page < 1 {
		return "", archive.ErrPageNotFound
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
		genCtx, cancel := context.WithTimeout(m.bgCtx, sfGenTimeout)
		defer cancel()
		writtenBytes, err := m.generateAndWritePage(genCtx, publicID, absCBZPath, page, dstPath, PageMaxWidth, PageQuality, force)
		if err == nil {
			writes := m.pageWrites.Add(1)
			if writtenBytes > 0 {
				if est := m.estimatedPageBytes.Load(); est >= 0 {
					m.estimatedPageBytes.Add(writtenBytes)
				}
			}
			est := m.estimatedPageBytes.Load()
			shouldPrune := (est < 0 && writes%128 == 0) || (est > m.pageCacheLimit)
			if shouldPrune && time.Now().Unix()-m.lastPruneUnix.Load() >= pruneMinIntervalSec {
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

func (m *Manager) generateAndWrite(ctx context.Context, publicID, absCBZPath string, page int, dstPath string, maxWidth int, quality float32, clamp bool, force bool) (string, error) {
	hash, _, err := m.generateAndWriteInternal(ctx, publicID, absCBZPath, page, dstPath, maxWidth, quality, clamp, force)
	return hash, err
}

func (m *Manager) generateAndWritePage(ctx context.Context, publicID, absCBZPath string, page int, dstPath string, maxWidth int, quality float32, force bool) (int64, error) {
	_, written, err := m.generateAndWriteInternal(ctx, publicID, absCBZPath, page, dstPath, maxWidth, quality, false, force)
	return written, err
}

func (m *Manager) generateAndWriteInternal(ctx context.Context, publicID, absCBZPath string, page int, dstPath string, maxWidth int, quality float32, clamp bool, force bool) (string, int64, error) {
	select {
	case m.sem <- struct{}{}:
		defer func() { <-m.sem }()
	case <-ctx.Done():
		return "", 0, ctx.Err()
	}

	m.memMu.Lock()
	if m.closed {
		m.memMu.Unlock()
		return "", 0, context.Canceled
	}
	m.bgWG.Add(1)
	m.memMu.Unlock()
	defer m.bgWG.Done()

	if !force {
		if st, err := os.Stat(dstPath); err == nil && st.Size() > 0 {
			return "", 0, nil
		}
	}

	m.beginGen()
	var decodedEst int64
	defer func() { m.endGen(decodedEst) }()

	wb := m.bufPool.Get().(*workerBuf)
	defer m.putWorkerBuf(wb)

	var (
		raw  []byte
		meta archive.PageMeta
		err  error
	)
	if clamp {
		raw, meta, err = m.pool.ReadPageByIndexClamped(absCBZPath, page, wb.src)
	} else {
		raw, meta, err = m.pool.ReadPageByIndex(absCBZPath, page, wb.src)
	}
	if err != nil {
		return "", 0, err
	}
	wb.src = raw

	resized, est, err := m.decodeAndResize(ctx, raw, maxWidth, wb)
	decodedEst = est
	if cap(raw) > maxPooledSrcBytes {
		wb.src = nil
	}
	raw = nil
	if err != nil {
		if meta.Path != "" {
			return "", 0, fmt.Errorf("page %d (%s): %w", page, meta.Path, err)
		}
		return "", 0, fmt.Errorf("page %d: %w", page, err)
	}

	wb.out.Reset()
	if err := encodeWebP(ctx, &wb.out, resized, quality); err != nil {
		return "", 0, fmt.Errorf("encode webp: %w", err)
	}

	data := wb.out.Bytes()
	// Hold per-cover lock only around the final atomic write so unrelated archives
	// in the same stripe never stall waiting for semaphore/decode work.
	if clamp {
		mu := m.coverLockFor(publicID)
		mu.Lock()
		err = m.writeFileAtomic(dstPath, data)
		mu.Unlock()
	} else {
		err = m.writeFileAtomic(dstPath, data)
	}
	if err != nil {
		return "", 0, err
	}

	sum := sha1.Sum(data)
	return hex.EncodeToString(sum[:8]), int64(len(data)), nil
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
	maxH := min(maxWebPDimension, maxWidth*4)
	dstW := int64(srcW)
	dstH := int64(srcH)
	if dstW > int64(maxWidth) {
		dstH = max(1, (dstH*int64(maxWidth)+dstW/2)/dstW)
		dstW = int64(maxWidth)
	}
	if dstH > int64(maxH) {
		dstW = max(1, (dstW*int64(maxH)+dstH/2)/dstH)
		dstH = int64(maxH)
	}
	return int(dstW), int(dstH)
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

func decodeStaticWebP(ctx context.Context, raw []byte, srcW, srcH, maxWidth int, wb *workerBuf) (image.Image, int64, error) {
	dstW, dstH := targetDimensions(srcW, srcH, maxWidth)
	opts := &decoder.Options{
		UseThreads: false,
	}
	if dstW < srcW || dstH < srcH {
		opts.Scale = image.Rect(0, 0, dstW, dstH)
	}
	dst := ensureNRGBABuf(wb, dstW, dstH)
	est := int64(dstW) * int64(dstH) * 4

	dec, err := decoder.NewDecoderBytes(raw, opts)
	if err == nil {
		img, decErr := dec.DecodeIntoContext(ctx, dst)
		if decErr == nil {
			return img, est, nil
		}
	}
	img, decErr := webp.DecodeContext(ctx, bytes.NewReader(raw), opts)
	if decErr == nil {
		return img, est, nil
	}
	return nil, 0, decErr
}

func (m *Manager) decodeAnimatedWebP(ctx context.Context, raw []byte, maxWidth int, wb *workerBuf) (image.Image, int64, error) {
	af, ok := extractWebPFirstFrame(raw)
	if !ok {
		return nil, 0, errors.New("animated webp has no decodable first frame")
	}

	srcW, srcH := af.frameW, af.frameH
	if srcW <= 0 || srcH <= 0 {
		feats, err := webp.GetFeatures(bytes.NewReader(af.staticWebP))
		if err != nil {
			return nil, 0, err
		}
		srcW, srcH = feats.Width, feats.Height
	}
	if srcW <= 0 || srcH <= 0 {
		return nil, 0, errors.New("animated webp first frame has invalid dimensions")
	}

	fullCanvas := af.frameX == 0 && af.frameY == 0 &&
		(af.canvasW == 0 || (srcW == af.canvasW && srcH == af.canvasH))
	if fullCanvas {
		return decodeStaticWebP(ctx, af.staticWebP, srcW, srcH, maxWidth, wb)
	}

	if af.canvasW <= 0 || af.canvasH <= 0 || int64(af.canvasW)*int64(af.canvasH) > webpAnimMaxCanvasPixels {
		return nil, 0, errors.New("animated webp canvas dimensions out of range")
	}

	if int64(af.canvasW)*int64(af.canvasH) > largeImagePixels {
		m.largeImgMu.Lock()
		defer m.largeImgMu.Unlock()
	}

	frameImg, err := webp.DecodeContext(ctx, bytes.NewReader(af.staticWebP), &decoder.Options{UseThreads: false})
	if err != nil {
		return nil, 0, err
	}
	canvas := compositeFrameOnCanvas(frameImg, af.canvasW, af.canvasH, af.frameX, af.frameY, af.bg, af.hasBG, af.doNotBlend)
	est := int64(af.canvasW) * int64(af.canvasH) * 4

	dstW, dstH := targetDimensions(af.canvasW, af.canvasH, maxWidth)
	if dstW == af.canvasW && dstH == af.canvasH {
		return canvas, est, nil
	}
	dst := ensureNRGBABuf(wb, dstW, dstH)
	downscaleImage(dst, canvas)
	return dst, est, nil
}

func (m *Manager) decodeAndResize(ctx context.Context, raw []byte, maxWidth int, wb *workerBuf) (image.Image, int64, error) {
	// Fast path for WebP: decode with on-the-fly scaling straight into reusable buffer,
	// or extract the first frame when the WebP container is animated.
	if isWebPHeader(raw) {
		feats, featErr := webp.GetFeatures(bytes.NewReader(raw))
		lastErr := featErr

		if featErr == nil && !feats.HasAnimation && feats.Width > 0 && feats.Height > 0 {
			if int64(feats.Width)*int64(feats.Height) > maxDecodedPixels {
				return nil, 0, fmt.Errorf("%w: image dimensions %dx%d exceed limit", ErrUnsupportedFormat, feats.Width, feats.Height)
			}
			img, est, err := decodeStaticWebP(ctx, raw, feats.Width, feats.Height, maxWidth, wb)
			if err == nil {
				return img, est, nil
			}
			lastErr = err
		}

		if (featErr == nil && feats.HasAnimation) || isAnimatedWebPHeader(raw) || lastErr != nil {
			img, est, err := m.decodeAnimatedWebP(ctx, raw, maxWidth, wb)
			if err == nil {
				return img, est, nil
			}
			if lastErr == nil || (featErr == nil && feats.HasAnimation) {
				lastErr = err
			}
		}

		return nil, 0, fmt.Errorf("%w: %v", ErrUnsupportedFormat, lastErr)
	}

	// Peek dimensions cheaply; serialize very large (>4MP) decodes so concurrent workers
	// cannot multiply full-resolution pixel allocations.
	cfg, _, cfgErr := image.DecodeConfig(bytes.NewReader(raw))
	if cfgErr == nil && int64(cfg.Width)*int64(cfg.Height) > maxDecodedPixels {
		return nil, 0, fmt.Errorf("%w: image dimensions %dx%d exceed limit", ErrUnsupportedFormat, cfg.Width, cfg.Height)
	}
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
