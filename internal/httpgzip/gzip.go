// Package httpgzip provides response compression for JSON responses.
//
// Only responses whose media type is exactly application/json are compressed.
// All other responses (images, downloads, streamed binaries, ...) are passed
// through untouched, preserving the streaming behaviour of the handlers.
package httpgzip

import (
	"compress/gzip"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

// AcceptsGzip reports whether the given Accept-Encoding header values permit
// a gzip-encoded response. An explicit "gzip" token wins over a "*" wildcard;
// a q=0 parameter refuses the token.
func AcceptsGzip(values []string) bool {
	var explicit, wildcard bool
	var explicitOK, wildcardOK bool
	for _, value := range values {
		for _, part := range strings.Split(value, ",") {
			fields := strings.Split(part, ";")
			name := strings.ToLower(strings.TrimSpace(fields[0]))
			if name != "gzip" && name != "*" {
				continue
			}
			q := 1.0
			for _, param := range fields[1:] {
				kv := strings.SplitN(strings.TrimSpace(param), "=", 2)
				if len(kv) == 2 && strings.EqualFold(strings.TrimSpace(kv[0]), "q") {
					v, err := strconv.ParseFloat(strings.TrimSpace(kv[1]), 64)
					if err != nil {
						q = 0
					} else {
						q = v
					}
				}
			}
			if name == "gzip" {
				explicit, explicitOK = true, q > 0
			} else {
				wildcard, wildcardOK = true, q > 0
			}
		}
	}
	if explicit {
		return explicitOK
	}
	return wildcard && wildcardOK
}

const minCompressSize = 256

var gzipWriterPool = sync.Pool{
	New: func() any {
		w, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
		return w
	},
}

// Handler wraps next and gzip-compresses JSON responses >= 256 bytes when the
// client accepts gzip. Everything else is passed through unchanged.
func Handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gw := &responseWriter{
			ResponseWriter: w,
			eligible:       r.Method != http.MethodHead && r.Header.Get("Range") == "" && AcceptsGzip(r.Header.Values("Accept-Encoding")),
		}
		completed := false
		defer func() {
			if completed {
				_ = gw.Close()
			} else {
				gw.abort()
			}
		}()
		next.ServeHTTP(gw, r)
		completed = true
	})
}

type responseWriter struct {
	http.ResponseWriter
	gz          *gzip.Writer
	eligible    bool
	wroteHeader bool
	pending     bool
	compress    bool
	closed      bool
	status      int
	buf         []byte
}

func mediaTypeOf(contentType string) string {
	mt, _, _ := strings.Cut(contentType, ";")
	return strings.ToLower(strings.TrimSpace(mt))
}

func bodyAllowed(status int) bool {
	// 1xx, 204 No Content, 205 Reset Content and 304 must not carry a body.
	return status >= http.StatusOK && status != http.StatusNoContent && status != http.StatusResetContent && status != http.StatusNotModified
}

func (w *responseWriter) WriteHeader(status int) {
	if w.wroteHeader {
		return
	}
	w.wroteHeader = true
	w.status = status

	isJSON := mediaTypeOf(w.Header().Get("Content-Type")) == "application/json"
	if isJSON {
		w.Header().Add("Vary", "Accept-Encoding")
	}
	if isJSON && w.eligible && bodyAllowed(status) && w.Header().Get("Content-Encoding") == "" {
		// Defer compression decision until buffered body reaches minCompressSize or Close/Flush.
		w.pending = true
		return
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *responseWriter) startGzip() error {
	w.pending = false
	w.compress = true
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Del("Content-Length")
	// The compressed representation differs from the identity one, so a
	// strong ETag copied from an upstream response must not be reused.
	w.Header().Del("ETag")
	w.ResponseWriter.WriteHeader(w.status)

	gz := gzipWriterPool.Get().(*gzip.Writer)
	gz.Reset(w.ResponseWriter)
	w.gz = gz
	if len(w.buf) > 0 {
		_, err := w.gz.Write(w.buf)
		w.buf = nil
		return err
	}
	return nil
}

func (w *responseWriter) flushIdentity(setContentLength bool) error {
	w.pending = false
	if setContentLength && w.Header().Get("Content-Length") == "" {
		w.Header().Set("Content-Length", strconv.Itoa(len(w.buf)))
	}
	w.ResponseWriter.WriteHeader(w.status)
	if len(w.buf) > 0 {
		_, err := w.ResponseWriter.Write(w.buf)
		w.buf = nil
		return err
	}
	return nil
}

func (w *responseWriter) Write(p []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	if w.pending {
		if len(w.buf)+len(p) < minCompressSize {
			w.buf = append(w.buf, p...)
			return len(p), nil
		}
		if err := w.startGzip(); err != nil {
			return 0, err
		}
	}
	if w.compress {
		return w.gz.Write(p)
	}
	return w.ResponseWriter.Write(p)
}

type writerOnly struct{ io.Writer }

// ReadFrom preserves the streaming fast path for pass-through responses and
// routes eligible JSON responses through Write so the size threshold applies.
func (w *responseWriter) ReadFrom(r io.Reader) (int64, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	if w.pending {
		return io.Copy(writerOnly{w}, r)
	}
	if w.compress {
		return io.Copy(w.gz, r)
	}
	if rf, ok := w.ResponseWriter.(io.ReaderFrom); ok {
		return rf.ReadFrom(r)
	}
	return io.Copy(w.ResponseWriter, r)
}

func (w *responseWriter) Flush() {
	if w.pending {
		_ = w.flushIdentity(false)
	}
	if w.compress && w.gz != nil {
		_ = w.gz.Flush()
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Unwrap lets http.ResponseController reach the underlying writer.
func (w *responseWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *responseWriter) abort() {
	if w.closed {
		return
	}
	w.closed = true
	w.pending = false
	w.buf = nil
	if w.gz != nil {
		// Do not call w.gz.Close() so panics do not emit a valid gzip trailer.
		w.gz.Reset(io.Discard)
		gzipWriterPool.Put(w.gz)
		w.gz = nil
	}
}

func (w *responseWriter) Close() error {
	if w.closed {
		return nil
	}
	w.closed = true
	if w.pending {
		return w.flushIdentity(true)
	}
	if w.gz == nil {
		return nil
	}
	err := w.gz.Close()
	// Release reference to the underlying http.ResponseWriter before returning to the pool.
	w.gz.Reset(io.Discard)
	gzipWriterPool.Put(w.gz)
	w.gz = nil
	return err
}
