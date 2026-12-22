package httpgzip

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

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

func TestAcceptsGzip(t *testing.T) {
	cases := []struct {
		values []string
		want   bool
	}{
		{nil, false},
		{[]string{""}, false},
		{[]string{"gzip"}, true},
		{[]string{"br, gzip"}, true},
		{[]string{"GZIP"}, true},
		{[]string{"deflate"}, false},
		{[]string{"gzip;q=0"}, false},
		{[]string{"gzip;q=0.0"}, false},
		{[]string{"gzip;q=0.5"}, true},
		{[]string{"*"}, true},
		{[]string{"gzip;q=0, *;q=1"}, false},
		{[]string{"*;q=0"}, false},
		{[]string{"*;q=0, gzip"}, true},
		{[]string{"deflate", "gzip"}, true},
	}
	for _, tc := range cases {
		if got := AcceptsGzip(tc.values); got != tc.want {
			t.Errorf("AcceptsGzip(%q) = %v, want %v", tc.values, got, tc.want)
		}
	}
}

func jsonHandler(body string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("ETag", `"v1"`)
		w.Header().Set("Content-Length", "5")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(body))
	})
}

var largeJSON = `{"data":"` + strings.Repeat("abcdefghij", 40) + `"}`

func doRequest(t *testing.T, h http.Handler, method, path string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestJSONCompressed(t *testing.T) {
	rec := doRequest(t, Handler(jsonHandler(largeJSON)), http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	if got := rec.Header().Get("Vary"); !strings.Contains(got, "Accept-Encoding") {
		t.Fatalf("Vary = %q, want Accept-Encoding", got)
	}
	if got := rec.Header().Get("Content-Length"); got != "" {
		t.Fatalf("Content-Length = %q, want removed", got)
	}
	if got := rec.Header().Get("ETag"); got != "" {
		t.Fatalf("ETag = %q, want removed on compressed variant", got)
	}
	if out := decodeGzip(t, rec.Body.Bytes()); string(out) != largeJSON {
		t.Fatalf("decoded body mismatch len=%d want %d", len(out), len(largeJSON))
	}
}

func TestSmallJSONStaysIdentity(t *testing.T) {
	rec := doRequest(t, Handler(jsonHandler("hello")), http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for tiny JSON (< %dB)", got, minCompressSize)
	}
	if rec.Body.String() != "hello" {
		t.Fatalf("body = %q, want hello", rec.Body.String())
	}
	if got := rec.Header().Get("Vary"); !strings.Contains(got, "Accept-Encoding") {
		t.Fatalf("Vary = %q, want Accept-Encoding", got)
	}
}

func TestJSONIdentityWhenNotAccepted(t *testing.T) {
	rec := doRequest(t, Handler(jsonHandler("hello")), http.MethodGet, "/", nil)
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty", got)
	}
	if rec.Body.String() != "hello" {
		t.Fatalf("body = %q, want hello", rec.Body.String())
	}
	if got := rec.Header().Get("Vary"); !strings.Contains(got, "Accept-Encoding") {
		t.Fatalf("Vary = %q, want Accept-Encoding even for identity JSON", got)
	}
}

func TestJSONIdentityWhenRangeRequested(t *testing.T) {
	rec := doRequest(t, Handler(jsonHandler("hello")), http.MethodGet, "/", map[string]string{
		"Accept-Encoding": "gzip",
		"Range":           "bytes=0-4",
	})
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for Range", got)
	}
	if rec.Body.String() != "hello" {
		t.Fatalf("body = %q, want hello", rec.Body.String())
	}
}

func TestNonJSONPassThrough(t *testing.T) {
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Content-Length", "4")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte{0xFF, 0xD8, 0xFF, 0xD9})
	}))
	rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for image", got)
	}
	if got := rec.Header().Get("Content-Length"); got != "4" {
		t.Fatalf("Content-Length = %q, want preserved 4", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), []byte{0xFF, 0xD8, 0xFF, 0xD9}) {
		t.Fatalf("body changed: %v", rec.Body.Bytes())
	}
}

func TestNoDoubleCompression(t *testing.T) {
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Encoding", "gzip")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("already-encoded"))
	}))
	rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if rec.Body.String() != "already-encoded" {
		t.Fatalf("body = %q, want untouched", rec.Body.String())
	}
}

func TestNoBodyStatusesPassThrough(t *testing.T) {
	for _, status := range []int{http.StatusNoContent, http.StatusNotModified, http.StatusResetContent} {
		h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(status)
		}))
		rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
		if rec.Code != status {
			t.Fatalf("status = %d, want %d", rec.Code, status)
		}
		if got := rec.Header().Get("Content-Encoding"); got != "" {
			t.Fatalf("status %d Content-Encoding = %q, want empty", status, got)
		}
		if rec.Body.Len() != 0 {
			t.Fatalf("status %d body = %q, want empty", status, rec.Body.String())
		}
	}
}

func TestHeadNotCompressed(t *testing.T) {
	rec := doRequest(t, Handler(jsonHandler("hello")), http.MethodHead, "/", map[string]string{"Accept-Encoding": "gzip"})
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for HEAD", got)
	}
}

func TestImplicitWriteHeaderCompressed(t *testing.T) {
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(largeJSON))
	}))
	rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	if out := decodeGzip(t, rec.Body.Bytes()); string(out) != largeJSON {
		t.Fatalf("decoded mismatch len=%d", len(out))
	}
}

func TestEmptyJSONBodyStaysIdentity(t *testing.T) {
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
	}))
	rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Fatalf("Content-Encoding = %q, want empty for empty body", got)
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("body = %q, want empty", rec.Body.String())
	}
}

// fakeWriter is a ResponseWriter that records ReaderFrom delegation.
type fakeWriter struct {
	header     http.Header
	body       bytes.Buffer
	status     int
	readFromOK bool
}

func (f *fakeWriter) Header() http.Header {
	if f.header == nil {
		f.header = make(http.Header)
	}
	return f.header
}
func (f *fakeWriter) Write(p []byte) (int, error) { return f.body.Write(p) }
func (f *fakeWriter) WriteHeader(status int)      { f.status = status }
func (f *fakeWriter) ReadFrom(r io.Reader) (int64, error) {
	f.readFromOK = true
	return io.Copy(&f.body, r)
}

type onlyReader struct{ io.Reader }

func TestPassThroughReadFromDelegation(t *testing.T) {
	fake := &fakeWriter{}
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		w.WriteHeader(http.StatusOK)
		_, _ = io.Copy(w, onlyReader{strings.NewReader("streamed-bytes")})
	}))
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	h.ServeHTTP(fake, req)
	if !fake.readFromOK {
		t.Fatal("pass-through ReadFrom was not delegated to underlying writer")
	}
	if fake.body.String() != "streamed-bytes" {
		t.Fatalf("body = %q, want streamed-bytes", fake.body.String())
	}
}

func TestCompressedReadFrom(t *testing.T) {
	fake := &fakeWriter{}
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = io.Copy(w, onlyReader{strings.NewReader(largeJSON)})
	}))
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	h.ServeHTTP(fake, req)
	if got := fake.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	if out := decodeGzip(t, fake.body.Bytes()); string(out) != largeJSON {
		t.Fatalf("decoded mismatch len=%d", len(out))
	}
}

func TestConcurrentCompressedResponses(t *testing.T) {
	h := Handler(jsonHandler(strings.Repeat("hello", 200)))
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
			if out := decodeGzip(t, rec.Body.Bytes()); string(out) != strings.Repeat("hello", 200) {
				t.Errorf("decoded mismatch len=%d", len(out))
			}
		}()
	}
	wg.Wait()
}

func TestFlushSmallJSONThenWriteMore(t *testing.T) {
	part1 := `{"a":"` + strings.Repeat("x", 20) + `",`
	part2 := `"b":"` + strings.Repeat("y", 40) + `"}`
	h := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(part1))
		w.(http.Flusher).Flush()
		_, _ = w.Write([]byte(part2))
	}))
	rec := doRequest(t, h, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if cl := rec.Header().Get("Content-Length"); cl != "" {
		t.Fatalf("Content-Length = %q, want empty when flushed before completion", cl)
	}
	if got := rec.Body.String(); got != part1+part2 {
		t.Fatalf("body = %q, want %q", got, part1+part2)
	}
}

func TestPanicPendingDoesNotFlush200(t *testing.T) {
	inner := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
		panic("boom")
	}))
	outer := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recover() != nil {
				http.Error(w, "recovered", http.StatusInternalServerError)
			}
		}()
		inner.ServeHTTP(w, r)
	})
	rec := doRequest(t, outer, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500 after panic while pending", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "recovered") {
		t.Fatalf("body = %q, want recovered error", rec.Body.String())
	}
}

func TestPanicMidGzipDoesNotEmitValidTrailer(t *testing.T) {
	inner := Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(largeJSON))
		panic("boom")
	}))
	var panicked bool
	outer := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recover() != nil {
				panicked = true
			}
		}()
		inner.ServeHTTP(w, r)
	})
	rec := doRequest(t, outer, http.MethodGet, "/", map[string]string{"Accept-Encoding": "gzip"})
	if !panicked {
		t.Fatal("expected panic")
	}
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	gr, err := gzip.NewReader(bytes.NewReader(rec.Body.Bytes()))
	if err == nil {
		_, err = io.ReadAll(gr)
		_ = gr.Close()
	}
	if err == nil {
		t.Fatal("expected truncated gzip stream error after panic, got clean EOF")
	}
}
