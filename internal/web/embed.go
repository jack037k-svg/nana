package web

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"nana/internal/httpgzip"
	"nana/internal/httputil"
	"nana/internal/singleflight"
)

//go:embed all:dist
var embeddedFS embed.FS

// compressedContentTypes maps target extensions to the Content-Type served
// for their pre-compressed representation. The mapping is explicit so it does
// not depend on the host MIME database.
var compressedContentTypes = map[string]string{
	".js":          "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".html":        "text/html; charset=utf-8",
	".svg":         "image/svg+xml",
	".webmanifest": "application/manifest+json",
}

type handler struct {
	root          fs.FS
	fileServer    http.Handler
	embedded      bool
	indexETag     string
	indexGzipETag string

	mu         sync.Mutex
	compressed map[string][]byte
	sf         singleflight.Group[string, []byte]
}

// NewHandler serves the compiled SPA bundle with HTML5 history fallback to index.html.
// When staticDir is non-empty, files are served directly from disk instead of the embedded FS.
func NewHandler(staticDir string) (http.Handler, error) {
	var root fs.FS
	if staticDir != "" {
		root = os.DirFS(staticDir)
	} else {
		sub, err := fs.Sub(embeddedFS, "dist")
		if err != nil {
			return nil, err
		}
		root = sub
	}
	return newHandler(root, staticDir == ""), nil
}

func newHandler(root fs.FS, embedded bool) http.Handler {
	var indexETag, indexGzipETag string
	if embedded {
		if raw, err := fs.ReadFile(root, "index.html"); err == nil {
			sum := sha256.Sum256(raw)
			h := hex.EncodeToString(sum[:8])
			indexETag = `"` + h + `"`
			indexGzipETag = `"` + h + `-gzip"`
		}
	}
	return &handler{
		root:          root,
		fileServer:    http.FileServer(http.FS(root)),
		embedded:      embedded,
		indexETag:     indexETag,
		indexGzipETag: indexGzipETag,
		compressed:    make(map[string][]byte),
	}
}

func (h *handler) serveIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Add("Vary", "Accept-Encoding")

	useGzip := h.embedded &&
		r.Method == http.MethodGet &&
		r.Header.Get("Range") == "" &&
		httpgzip.AcceptsGzip(r.Header.Values("Accept-Encoding"))

	var etag string
	if h.embedded && h.indexETag != "" {
		if useGzip {
			etag = h.indexGzipETag
		} else {
			etag = h.indexETag
		}
		w.Header().Set("ETag", etag)
		if (r.Method == http.MethodGet || r.Method == http.MethodHead) &&
			httputil.MatchesETag(r.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}

	if useGzip {
		if gz, ok := h.compressedBytes("index.html"); ok {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Set("Content-Length", strconv.Itoa(len(gz)))
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(gz)
			return
		}
	}

	indexBytes, err := fs.ReadFile(h.root, "index.html")
	if err != nil {
		http.Error(w, "SPA bundle not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(indexBytes))
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		http.NotFound(w, r)
		return
	}

	cleanPath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if cleanPath == "" || cleanPath == "." || cleanPath == "index.html" {
		h.serveIndex(w, r)
		return
	}

	if info, err := fs.Stat(h.root, cleanPath); err == nil && !info.IsDir() {
		if strings.HasPrefix(cleanPath, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else if cleanPath == "manifest.webmanifest" {
			w.Header().Set("Cache-Control", "no-cache")
		}
		if _, isTarget := compressedContentTypes[strings.ToLower(path.Ext(cleanPath))]; isTarget {
			w.Header().Add("Vary", "Accept-Encoding")
		}
		if h.serveCompressed(w, r, cleanPath) {
			return
		}
		h.fileServer.ServeHTTP(w, r)
		return
	}

	// SPA client-side route fallback
	h.serveIndex(w, r)
}

// serveCompressed serves the cached gzip representation of cleanPath when the
// request is eligible. It reports false when the caller should fall back to
// the plain FileServer/manual path. Callers set Cache-Control (and Vary for
// target extensions) before calling.
func (h *handler) serveCompressed(w http.ResponseWriter, r *http.Request, cleanPath string) bool {
	if !h.embedded || r.Method != http.MethodGet {
		return false
	}
	if r.Header.Get("Range") != "" || r.Header.Get("If-Modified-Since") != "" {
		return false
	}
	if !httpgzip.AcceptsGzip(r.Header.Values("Accept-Encoding")) {
		return false
	}
	contentType, ok := compressedContentTypes[strings.ToLower(path.Ext(cleanPath))]
	if !ok {
		return false
	}
	gz, ok := h.compressedBytes(cleanPath)
	if !ok {
		return false
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Length", strconv.Itoa(len(gz)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(gz)
	return true
}

// compressedBytes returns the gzip-9 representation of the file at cleanPath,
// computing and caching it on first use. Embedded files never change during
// the process lifetime, so cached entries never need invalidation.
func (h *handler) compressedBytes(cleanPath string) ([]byte, bool) {
	h.mu.Lock()
	if gz, ok := h.compressed[cleanPath]; ok {
		h.mu.Unlock()
		return gz, true
	}
	h.mu.Unlock()

	gz, err := h.sf.Do(cleanPath, func() ([]byte, error) {
		h.mu.Lock()
		if existing, ok := h.compressed[cleanPath]; ok {
			h.mu.Unlock()
			return existing, nil
		}
		h.mu.Unlock()

		raw, err := fs.ReadFile(h.root, cleanPath)
		if err != nil {
			return nil, err
		}
		var buf bytes.Buffer
		gw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		if err != nil {
			return nil, err
		}
		if _, err := gw.Write(raw); err != nil {
			return nil, err
		}
		if err := gw.Close(); err != nil {
			return nil, err
		}
		data := buf.Bytes()

		h.mu.Lock()
		defer h.mu.Unlock()
		if existing, ok := h.compressed[cleanPath]; ok {
			return existing, nil
		}
		h.compressed[cleanPath] = data
		return data, nil
	})
	if err != nil {
		return nil, false
	}
	return gz, true
}
