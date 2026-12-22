package web

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"nana/internal/httpgzip"
)

var (
	jsContent   = []byte(strings.Repeat("console.log('nana');", 200))
	cssContent  = []byte(strings.Repeat(".nana{color:red}", 200))
	htmlContent = []byte("<!doctype html><html><body><div id=\"root\"></div></body></html>")
	svgContent  = []byte(strings.Repeat("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>", 20))
	trustJSON   = []byte(strings.Repeat(`{"name":"nana"}`, 50))
	textContent = []byte(strings.Repeat("plain text ", 100))
)

func testRoot() fstest.MapFS {
	return fstest.MapFS{
		"index.html":           {Data: htmlContent},
		"assets/app.js":        {Data: jsContent},
		"assets/app.css":       {Data: cssContent},
		"assets/data.txt":      {Data: textContent},
		"icon.svg":             {Data: svgContent},
		"manifest.webmanifest": {Data: trustJSON},
	}
}

func newTestHandler(embedded bool) (*handler, http.Handler) {
	h := newHandler(testRoot(), embedded)
	return h.(*handler), h
}

func doGet(t *testing.T, h http.Handler, method, target string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decodeGzip(t *testing.T, data []byte) []byte {
	t.Helper()
	r, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("gzip.NewReader: %v", err)
	}
	out, err := io.ReadAll(r)
	if err != nil {
		t.Fatalf("read gzip body: %v", err)
	}
	if err := r.Close(); err != nil {
		t.Fatalf("close gzip reader: %v", err)
	}
	return out
}

var gzipHeader = map[string]string{"Accept-Encoding": "gzip"}

func TestStaticJSCompressedAndCached(t *testing.T) {
	hh, h := newTestHandler(true)

	rec := doGet(t, h, http.MethodGet, "/assets/app.js", gzipHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	if got := rec.Header().Get("Content-Type"); got != "text/javascript; charset=utf-8" {
		t.Fatalf("Content-Type = %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Fatalf("Cache-Control = %q", got)
	}
	if got := rec.Header().Get("Vary"); !strings.Contains(got, "Accept-Encoding") {
		t.Fatalf("Vary = %q", got)
	}
	if got := rec.Header().Get("Content-Length"); got != strconv.Itoa(len(rec.Body.Bytes())) {
		t.Fatalf("Content-Length = %q, want %d", got, len(rec.Body.Bytes()))
	}
	if out := decodeGzip(t, rec.Body.Bytes()); !bytes.Equal(out, jsContent) {
		t.Fatalf("decoded mismatch len=%d want %d", len(out), len(jsContent))
	}
	if len(hh.compressed) != 1 {
		t.Fatalf("compressed cache entries = %d, want 1", len(hh.compressed))
	}

	// Second request reuses the cached representation.
	rec2 := doGet(t, h, http.MethodGet, "/assets/app.js", gzipHeader)
	if !bytes.Equal(rec.Body.Bytes(), rec2.Body.Bytes()) {
		t.Fatal("second response differs from cached representation")
	}
	if len(hh.compressed) != 1 {
		t.Fatalf("compressed cache entries after 2nd request = %d, want 1", len(hh.compressed))
	}
}

func TestStaticCompressedTypes(t *testing.T) {
	cases := []struct {
		path        string
		want        []byte
		contentType string
		cacheCtrl   string
	}{
		{"/assets/app.css", cssContent, "text/css; charset=utf-8", "public, max-age=31536000, immutable"},
		{"/index.html", htmlContent, "text/html; charset=utf-8", "no-cache"},
		{"/icon.svg", svgContent, "image/svg+xml", ""},
		{"/manifest.webmanifest", trustJSON, "application/manifest+json", "no-cache"},
	}
	for _, tc := range cases {
		_, h := newTestHandler(true)
		rec := doGet(t, h, http.MethodGet, tc.path, gzipHeader)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s status = %d", tc.path, rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); got != tc.contentType {
			t.Errorf("%s Content-Type = %q, want %q", tc.path, got, tc.contentType)
		}
		if got := rec.Header().Get("Cache-Control"); got != tc.cacheCtrl {
			t.Errorf("%s Cache-Control = %q, want %q", tc.path, got, tc.cacheCtrl)
		}
		if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
			t.Errorf("%s Content-Encoding = %q, want gzip", tc.path, got)
		}
		if out := decodeGzip(t, rec.Body.Bytes()); !bytes.Equal(out, tc.want) {
			t.Errorf("%s decoded mismatch", tc.path)
		}
	}
}

func TestStaticIdentityWithoutGzip(t *testing.T) {
	hh, h := newTestHandler(true)
	rec := doGet(t, h, http.MethodGet, "/assets/app.js", nil)
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), jsContent) {
		t.Fatal("identity body mismatch")
	}
	if len(hh.compressed) != 0 {
		t.Fatalf("compressed cache entries = %d, want 0 (identity must not populate cache)", len(hh.compressed))
	}
}

func TestStaticRangePassThrough(t *testing.T) {
	_, h := newTestHandler(true)
	rec := doGet(t, h, http.MethodGet, "/assets/app.js", map[string]string{
		"Accept-Encoding": "gzip",
		"Range":           "bytes=0-9",
	})
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status = %d, want 206", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for Range", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), jsContent[:10]) {
		t.Fatalf("range body = %q, want first 10 bytes", rec.Body.Bytes())
	}
}

func TestStaticHeadPassThrough(t *testing.T) {
	_, h := newTestHandler(true)
	rec := doGet(t, h, http.MethodHead, "/assets/app.js", gzipHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for HEAD", got)
	}
	if got := rec.Header().Get("Content-Length"); got != strconv.Itoa(len(jsContent)) {
		t.Fatalf("Content-Length = %q, want %d", got, len(jsContent))
	}
}

func TestStaticConditionalPassThrough(t *testing.T) {
	_, h := newTestHandler(true)
	rec := doGet(t, h, http.MethodGet, "/assets/app.js", map[string]string{
		"Accept-Encoding":   "gzip",
		"If-Modified-Since": "Wed, 01 Jan 2098 00:00:00 GMT",
	})
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for conditional request", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), jsContent) {
		t.Fatal("conditional identity body mismatch")
	}
}

func TestStaticNonTargetPassThrough(t *testing.T) {
	_, h := newTestHandler(true)
	rec := doGet(t, h, http.MethodGet, "/assets/data.txt", gzipHeader)
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for .txt", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), textContent) {
		t.Fatal("txt body mismatch")
	}
}

func TestStaticDirModeBypassesCache(t *testing.T) {
	hh, h := newTestHandler(false)
	rec := doGet(t, h, http.MethodGet, "/assets/app.js", gzipHeader)
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty in StaticDir mode", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), jsContent) {
		t.Fatal("StaticDir body mismatch")
	}
	if len(hh.compressed) != 0 {
		t.Fatalf("compressed cache entries = %d, want 0 in StaticDir mode", len(hh.compressed))
	}
}

func TestSPAFallbackCompressed(t *testing.T) {
	hh, h := newTestHandler(true)

	rec := doGet(t, h, http.MethodGet, "/read/abc123", gzipHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip for SPA fallback", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("Cache-Control = %q, want no-cache", got)
	}
	if out := decodeGzip(t, rec.Body.Bytes()); !bytes.Equal(out, htmlContent) {
		t.Fatal("SPA fallback decoded mismatch")
	}

	// Direct /index.html and fallback share the same cache entry.
	rec2 := doGet(t, h, http.MethodGet, "/index.html", gzipHeader)
	if !bytes.Equal(rec.Body.Bytes(), rec2.Body.Bytes()) {
		t.Fatal("direct index representation differs from fallback representation")
	}
	if len(hh.compressed) != 1 {
		t.Fatalf("compressed cache entries = %d, want 1 (shared index.html key)", len(hh.compressed))
	}
	if _, ok := hh.compressed["index.html"]; !ok {
		t.Fatalf("cache keys = %v, want index.html", hh.compressed)
	}
}

func TestStaticNotDoubleCompressedByJSONMiddleware(t *testing.T) {
	_, h := newTestHandler(true)
	wrapped := httpgzip.Handler(h)
	rec := doGet(t, wrapped, http.MethodGet, "/assets/app.js", gzipHeader)
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want single gzip", got)
	}
	// A single decode must yield the original file; double compression would fail this.
	if out := decodeGzip(t, rec.Body.Bytes()); !bytes.Equal(out, jsContent) {
		t.Fatal("decoded (once) body mismatch; possible double compression")
	}
}

func TestStaticCompressedConcurrent(t *testing.T) {
	hh, h := newTestHandler(true)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/assets/app.js", nil)
			req.Header.Set("Accept-Encoding", "gzip")
			h.ServeHTTP(rec, req)
			out := decodeGzip(t, rec.Body.Bytes())
			if !bytes.Equal(out, jsContent) {
				t.Errorf("concurrent decoded mismatch")
			}
		}()
	}
	wg.Wait()
	if len(hh.compressed) != 1 {
		t.Fatalf("compressed cache entries = %d, want 1", len(hh.compressed))
	}
}

func TestEmbeddedSmoke(t *testing.T) {
	h, err := NewHandler("")
	if err != nil {
		t.Fatalf("NewHandler: %v", err)
	}
	entries, err := fs.ReadDir(embeddedFS, "dist/assets")
	if err != nil {
		t.Skipf("no embedded assets: %v", err)
	}
	var jsName string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".js") {
			jsName = e.Name()
			break
		}
	}
	if jsName == "" {
		t.Skip("no JS asset in embedded dist")
	}
	want, err := fs.ReadFile(embeddedFS, "dist/assets/"+jsName)
	if err != nil {
		t.Fatalf("read embedded asset: %v", err)
	}
	rec := doGet(t, h, http.MethodGet, "/assets/"+jsName, gzipHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip (embedded mode)", got)
	}
	if out := decodeGzip(t, rec.Body.Bytes()); !bytes.Equal(out, want) {
		t.Fatal("embedded decoded mismatch")
	}

	// SPA fallback through embedded handler.
	rec2 := doGet(t, h, http.MethodGet, "/settings", gzipHeader)
	if rec2.Code != http.StatusOK {
		t.Fatalf("fallback status = %d", rec2.Code)
	}
	if got := rec2.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("fallback Content-Encoding = %q, want gzip", got)
	}
}

func TestIndexHTMLAndSPAFallbackETag(t *testing.T) {
	_, h := newTestHandler(true)

	rec := doGet(t, h, http.MethodGet, "/index.html", gzipHeader)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	etag := rec.Header().Get("ETag")
	if etag == "" {
		t.Fatal("expected non-empty ETag for /index.html")
	}

	// Revalidation with matching ETag returns 304 without body.
	rec304 := doGet(t, h, http.MethodGet, "/index.html", map[string]string{
		"Accept-Encoding": "gzip",
		"If-None-Match":   etag,
	})
	if rec304.Code != http.StatusNotModified {
		t.Fatalf("status = %d, want 304", rec304.Code)
	}
	if rec304.Body.Len() != 0 {
		t.Fatalf("304 body len = %d, want 0", rec304.Body.Len())
	}

	// SPA fallback shares the same ETag and returns 304 on match.
	recFallback304 := doGet(t, h, http.MethodGet, "/settings", map[string]string{
		"Accept-Encoding": "gzip",
		"If-None-Match":   "W/" + etag,
	})
	if recFallback304.Code != http.StatusNotModified {
		t.Fatalf("fallback status = %d, want 304", recFallback304.Code)
	}

	// Stale If-None-Match on /index.html with gzip must return 200 gzip (never 301).
	recStale := doGet(t, h, http.MethodGet, "/index.html", map[string]string{
		"Accept-Encoding": "gzip",
		"If-None-Match":   `"stale"`,
	})
	if recStale.Code != http.StatusOK {
		t.Fatalf("stale ETag /index.html status = %d, want 200", recStale.Code)
	}
	if got := recStale.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("stale ETag Content-Encoding = %q, want gzip", got)
	}
	if out := decodeGzip(t, recStale.Body.Bytes()); !bytes.Equal(out, htmlContent) {
		t.Fatal("stale ETag decoded body mismatch")
	}

	// Gzip ETag differs from identity ETag.
	recIdentity := doGet(t, h, http.MethodGet, "/index.html", nil)
	if recIdentity.Code != http.StatusOK {
		t.Fatalf("identity /index.html status = %d, want 200", recIdentity.Code)
	}
	idETag := recIdentity.Header().Get("ETag")
	if idETag == "" || idETag == etag {
		t.Fatalf("identity ETag=%q must differ from gzip ETag=%q", idETag, etag)
	}

	// HEAD on /index.html and SPA fallback must return 200 with empty body.
	for _, p := range []string{"/index.html", "/settings"} {
		recHead := doGet(t, h, http.MethodHead, p, gzipHeader)
		if recHead.Code != http.StatusOK {
			t.Fatalf("HEAD %s status = %d, want 200", p, recHead.Code)
		}
		if recHead.Body.Len() != 0 {
			t.Fatalf("HEAD %s body len = %d, want 0", p, recHead.Body.Len())
		}
	}
}
