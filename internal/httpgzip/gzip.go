// Package httpgzip provides response compression (zstd/gzip) for JSON responses.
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

	"github.com/klauspost/compress/gzhttp"
)

const minCompressSize = 256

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

func mediaTypeOf(contentType string) string {
	mt, _, _ := strings.Cut(contentType, ";")
	return strings.ToLower(strings.TrimSpace(mt))
}

var wrapJSON = func() func(http.Handler) http.HandlerFunc {
	wrapper, err := gzhttp.NewWrapper(
		gzhttp.ContentTypeFilter(func(ct string) bool {
			return mediaTypeOf(ct) == "application/json"
		}),
		gzhttp.MinSize(minCompressSize),
		gzhttp.CompressionLevel(gzip.BestSpeed),
		gzhttp.DropETag(),
		gzhttp.EnableGzip(true),
		gzhttp.EnableZstd(true),
		gzhttp.PreferZstd(true),
		gzhttp.ZstdCompressionLevel(1),
	)
	if err != nil {
		panic("httpgzip: invalid gzhttp config: " + err.Error())
	}
	return wrapper
}()

// Handler wraps next and compresses JSON responses >= 256 bytes using zstd or
// gzip according to Accept-Encoding (preferring zstd when both are accepted).
// Everything else is passed through unchanged.
func Handler(next http.Handler) http.Handler {
	wrapped := wrapJSON(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead || r.Header.Get("Range") != "" {
			next.ServeHTTP(&jsonVaryWriter{ResponseWriter: w}, r)
			return
		}
		wrapped.ServeHTTP(&jsonVaryWriter{ResponseWriter: w}, r)
	})
}

// jsonVaryWriter ensures Vary: Accept-Encoding is present on JSON responses,
// including identity/small/HEAD/Range variants, while delegating ReadFrom and
// ResponseController access cleanly to the underlying writer.
type jsonVaryWriter struct {
	http.ResponseWriter
	checked bool
}

func (w *jsonVaryWriter) ensureVary() {
	if w.checked {
		return
	}
	w.checked = true
	if mediaTypeOf(w.Header().Get("Content-Type")) == "application/json" {
		hasVary := false
		for _, v := range w.Header().Values("Vary") {
			for _, part := range strings.Split(v, ",") {
				if strings.EqualFold(strings.TrimSpace(part), "Accept-Encoding") {
					hasVary = true
					break
				}
			}
		}
		if !hasVary {
			w.Header().Add("Vary", "Accept-Encoding")
		}
	}
}

func (w *jsonVaryWriter) WriteHeader(status int) {
	w.ensureVary()
	w.ResponseWriter.WriteHeader(status)
}

func (w *jsonVaryWriter) Write(p []byte) (int, error) {
	w.ensureVary()
	return w.ResponseWriter.Write(p)
}

func (w *jsonVaryWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

func (w *jsonVaryWriter) ReadFrom(r io.Reader) (int64, error) {
	w.ensureVary()
	if rf, ok := w.ResponseWriter.(io.ReaderFrom); ok {
		return rf.ReadFrom(r)
	}
	return io.Copy(w.ResponseWriter, r)
}
