package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"nana/internal/model"
)

func makeJPEGBytes(t *testing.T, r, g, b uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 64, 96))
	for y := 0; y < 96; y++ {
		for x := 0; x < 64; x++ {
			img.SetRGBA(x, y, color.RGBA{r, g, b, 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}
	return buf.Bytes()
}

func makeZipWithEntries(t *testing.T, entries map[string][]byte) []byte {
	t.Helper()
	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	for name, data := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write(data); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	return out.Bytes()
}

func uploadCustomCBZ(t *testing.T, mux *http.ServeMux, filename string, data []byte, fields map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	if data != nil {
		fw, err := mw.CreateFormFile("file", filename)
		if err != nil {
			t.Fatalf("CreateFormFile: %v", err)
		}
		_, _ = fw.Write(data)
	}
	for k, v := range fields {
		_ = mw.WriteField(k, v)
	}
	_ = mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/archives", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestDownloadBackupCleansUpTempDir(t *testing.T) {
	mux, _, srv := setupTestServer(t)
	_ = uploadViaV1(t, mux, "BackupBook.cbz", "artist:Alpha")

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/system/backup", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("backup status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !bytes.HasPrefix(rec.Body.Bytes(), []byte("SQLite format 3\x00")) {
		t.Fatal("backup missing SQLite magic header")
	}

	dbDir := filepath.Dir(srv.store.DBPath())
	entries, err := os.ReadDir(dbDir)
	if err != nil {
		t.Fatalf("ReadDir dbDir: %v", err)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "nana-backup-") {
			t.Fatalf("leaked backup temp dir after download: %s", e.Name())
		}
	}
}

func TestTagPreviewsAPIEdgeCases(t *testing.T) {
	mux, _ := setupTestAPI(t)
	_ = uploadViaV1(t, mux, "PrevOne.cbz", "artist:Space Author, tag:-leading, series:OldName")
	_ = uploadViaV1(t, mux, "PrevTwo.cbz", "artist:Space Author, series:NewName, meta:hiddenTag")

	// Merge alias.
	mreq := httptest.NewRequest(http.MethodPost, "/api/v1/tags/merge", strings.NewReader(`{"sources":["series:OldName"],"target":"series:NewName"}`))
	mreq.Header.Set("Content-Type", "application/json")
	mrec := httptest.NewRecorder()
	mux.ServeHTTP(mrec, mreq)
	if mrec.Code != http.StatusOK {
		t.Fatalf("merge status=%d body=%s", mrec.Code, mrec.Body.String())
	}

	// Hide meta:hiddenTag.
	vreq := httptest.NewRequest(http.MethodPost, "/api/v1/tags/visibility", strings.NewReader(`{"hidden":true,"tags":["meta:hiddenTag"]}`))
	vreq.Header.Set("Content-Type", "application/json")
	vrec := httptest.NewRecorder()
	mux.ServeHTTP(vrec, vreq)
	if vrec.Code != http.StatusOK {
		t.Fatalf("visibility status=%d body=%s", vrec.Code, vrec.Body.String())
	}

	// Request previews with spaces, leading '-', trailing '$', quotes, alias, and hidden tag.
	payload := `{"tags":["\"artist:Space Author\"$","tag:-leading$","series:OldName","meta:hiddenTag"],"limit":4}`
	preq := httptest.NewRequest(http.MethodPost, "/api/v1/tags/previews", strings.NewReader(payload))
	preq.Header.Set("Content-Type", "application/json")
	prec := httptest.NewRecorder()
	mux.ServeHTTP(prec, preq)
	if prec.Code != http.StatusOK {
		t.Fatalf("previews status=%d body=%s", prec.Code, prec.Body.String())
	}
	var resp struct {
		Previews map[string]tagPreviewEntryDTO `json:"previews"`
	}
	if err := json.Unmarshal(prec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode previews: %v", err)
	}
	if resp.Previews[`"artist:Space Author"$`].Total != 2 {
		t.Fatalf("space author total = %d, want 2", resp.Previews[`"artist:Space Author"$`].Total)
	}
	if resp.Previews[`tag:-leading$`].Total != 1 {
		t.Fatalf("leading dash total = %d, want 1", resp.Previews[`tag:-leading$`].Total)
	}
	if resp.Previews[`series:OldName`].Total != 2 {
		t.Fatalf("alias total = %d, want 2", resp.Previews[`series:OldName`].Total)
	}
	if resp.Previews[`meta:hiddenTag`].Total != 0 {
		t.Fatalf("hidden tag total = %d, want 0", resp.Previews[`meta:hiddenTag`].Total)
	}
}

func TestMediaCSPFallbackAndStaleCoverRemoval(t *testing.T) {
	mux, _, srv := setupTestServer(t)
	jpg := makeJPEGBytes(t, 120, 80, 200)
	// Page 1 is JPEG (supported), page 2 is SVG (unsupported for WebP thumbnailing).
	svgBytes := []byte(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><script>alert(1)</script></svg>`)
	cbz := makeZipWithEntries(t, map[string][]byte{
		"001.jpg": jpg,
		"002.svg": svgBytes,
	})
	upRec := uploadCustomCBZ(t, mux, "MixedMedia.cbz", cbz, nil)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload status=%d body=%s", upRec.Code, upRec.Body.String())
	}
	var arc model.Archive
	_ = json.Unmarshal(upRec.Body.Bytes(), &arc)

	// 1. Page stream sets CSP sandbox header.
	pRec := httptest.NewRecorder()
	mux.ServeHTTP(pRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/pages/1", nil))
	if pRec.Code != http.StatusOK {
		t.Fatalf("page status=%d", pRec.Code)
	}
	if csp := pRec.Header().Get("Content-Security-Policy"); csp != "default-src 'none'; sandbox" {
		t.Fatalf("page CSP = %q, want default-src 'none'; sandbox", csp)
	}

	// 2. Warm cover thumbnail from page 1 (JPEG -> WebP) and verify CSP header.
	tRec := httptest.NewRecorder()
	mux.ServeHTTP(tRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/thumbnail", nil))
	if tRec.Code != http.StatusOK || tRec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("cover status=%d ct=%s", tRec.Code, tRec.Header().Get("Content-Type"))
	}
	if csp := tRec.Header().Get("Content-Security-Policy"); csp != "default-src 'none'; sandbox" {
		t.Fatalf("cover CSP = %q, want default-src 'none'; sandbox", csp)
	}
	coverPath := srv.thumbs.CoverPath(arc.ID)
	if _, err := os.Stat(coverPath); err != nil {
		t.Fatalf("expected cover file to exist: %v", err)
	}

	// 3. Clearing thumb_hash in DB triggers backfill + 304 on matching ETag.
	if err := srv.store.UpdateThumbnailPage(context.Background(), arc.ID, 1, ""); err != nil {
		t.Fatalf("clear thumb_hash: %v", err)
	}
	reRec := httptest.NewRecorder()
	mux.ServeHTTP(reRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/thumbnail", nil))
	if reRec.Code != http.StatusOK {
		t.Fatalf("backfill cover status=%d", reRec.Code)
	}
	newETag := reRec.Header().Get("ETag")
	if newETag == "" {
		t.Fatal("expected backfilled ETag")
	}
	re304Req := httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/thumbnail", nil)
	re304Req.Header.Set("If-None-Match", newETag)
	re304Rec := httptest.NewRecorder()
	mux.ServeHTTP(re304Rec, re304Req)
	if re304Rec.Code != http.StatusNotModified {
		t.Fatalf("expected 304 after hash backfill, got %d", re304Rec.Code)
	}

	// 4. Page 2 (SVG) raw fallback streams with CSP sandbox, and noFallback=true returns 404.
	fbRec := httptest.NewRecorder()
	mux.ServeHTTP(fbRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/thumbnail?page=2", nil))
	if fbRec.Code != http.StatusOK {
		t.Fatalf("svg fallback status=%d body=%s", fbRec.Code, fbRec.Body.String())
	}
	if csp := fbRec.Header().Get("Content-Security-Policy"); csp != "default-src 'none'; sandbox" {
		t.Fatalf("fallback CSP = %q, want default-src 'none'; sandbox", csp)
	}
	if !bytes.Equal(fbRec.Body.Bytes(), svgBytes) {
		t.Fatalf("fallback body mismatch")
	}

	nfRec := httptest.NewRecorder()
	mux.ServeHTTP(nfRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/thumbnail?page=2&noFallback=true", nil))
	if nfRec.Code != http.StatusNotFound {
		t.Fatalf("noFallback=true status=%d, want 404", nfRec.Code)
	}

	// 5. PUT thumbnail to unsupported page 2 deletes stale cover WebP and GET serves raw fallback.
	putReq := httptest.NewRequest(http.MethodPut, "/api/v1/archives/"+arc.ID+"/thumbnail", strings.NewReader(`{"page":2}`))
	putReq.Header.Set("Content-Type", "application/json")
	putRec := httptest.NewRecorder()
	mux.ServeHTTP(putRec, putReq)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT thumbnail status=%d body=%s", putRec.Code, putRec.Body.String())
	}
	if _, err := os.Stat(coverPath); !os.IsNotExist(err) {
		t.Fatalf("expected stale cover WebP to be removed, stat err=%v", err)
	}
	afterPutRec := httptest.NewRecorder()
	mux.ServeHTTP(afterPutRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arc.ID+"/thumbnail", nil))
	if afterPutRec.Code != http.StatusOK || !bytes.Equal(afterPutRec.Body.Bytes(), svgBytes) {
		t.Fatalf("expected raw svg cover fallback after PUT page=2, status=%d", afterPutRec.Code)
	}
}

func TestDownloadRangeAndContentDisposition(t *testing.T) {
	mux, _ := setupTestAPI(t)
	id := uploadViaV1(t, mux, `book; part=1.cbz`, "")

	req := httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+id+"/download", nil)
	req.Header.Set("Range", "bytes=0-15")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("range download status=%d, want 206", rec.Code)
	}
	if rec.Body.Len() != 16 {
		t.Fatalf("range body len=%d, want 16", rec.Body.Len())
	}
	cd := rec.Header().Get("Content-Disposition")
	if !strings.HasPrefix(cd, "attachment;") {
		t.Fatalf("Content-Disposition = %q, want attachment", cd)
	}
	if !strings.Contains(cd, "book;") {
		t.Fatalf("expected semicolon preserved safely in Content-Disposition, got %q", cd)
	}

	// Verify quote and semicolon escaping cross-platform (Windows forbids '"' in NTFS paths).
	escaped := contentDispositionAttachment(`book; part="1".cbz`)
	if !strings.HasPrefix(escaped, "attachment;") || strings.Contains(escaped, `part="1"`) {
		t.Fatalf("unexpected escaped Content-Disposition: %q", escaped)
	}
	if !strings.Contains(escaped, `\"1\"`) {
		t.Fatalf("expected escaped quotes in Content-Disposition, got %q", escaped)
	}
}

func TestUploadErrorPaths(t *testing.T) {
	mux, _, srv := setupTestServer(t)
	srv.SetMaxUploadBytes(128)

	// Missing file field -> 400.
	rec := uploadCustomCBZ(t, mux, "", nil, map[string]string{"title": "No File"})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("missing file status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Oversized file -> 413 payload_too_large.
	rec = uploadCustomCBZ(t, mux, "TooBig.cbz", makeCBZBytes(t), nil)
	if rec.Code != http.StatusRequestEntityTooLarge || !strings.Contains(rec.Body.String(), `"code":"payload_too_large"`) {
		t.Fatalf("oversized status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Raise limit and test empty ZIP -> 400 without "invalid input: " prefix.
	srv.SetMaxUploadBytes(10 << 20)
	emptyZip := makeZipWithEntries(t, map[string][]byte{"readme.txt": []byte("not an image")})
	rec = uploadCustomCBZ(t, mux, "Empty.cbz", emptyZip, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty zip status=%d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "invalid input: ") {
		t.Fatalf("expected stripped invalid input prefix, got %s", rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "archive contains no supported image pages") {
		t.Fatalf("expected empty archive message, got %s", rec.Body.String())
	}

	// Oversized title -> 400.
	rec = uploadCustomCBZ(t, mux, "LongTitle.cbz", makeCBZBytes(t), map[string]string{"title": strings.Repeat("a", 1001)})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("long title status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Oversized summary -> 400.
	rec = uploadCustomCBZ(t, mux, "LongSummary.cbz", makeCBZBytes(t), map[string]string{"summary": strings.Repeat("b", 10001)})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("long summary status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestTocAndTagVisibilityAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)
	id := uploadViaV1(t, mux, "TocVis.cbz", "artist:Alpha, mood:calm")

	// PUT TOC entry (default title when empty, then custom title).
	req := httptest.NewRequest(http.MethodPut, "/api/v1/archives/"+id+"/toc", strings.NewReader(`{"page":2}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"name":"Page 2"`) {
		t.Fatalf("PUT toc default status=%d body=%s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPut, "/api/v1/archives/"+id+"/toc", strings.NewReader(`{"page":2,"title":"Chapter 1"}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"name":"Chapter 1"`) {
		t.Fatalf("PUT toc custom status=%d body=%s", rec.Code, rec.Body.String())
	}

	// DELETE TOC entry.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/api/v1/archives/"+id+"/toc/2", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE toc status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Tag visibility: reserved namespace rejected.
	req = httptest.NewRequest(http.MethodPost, "/api/v1/tags/visibility", strings.NewReader(`{"hidden":true,"namespace":"date_added"}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("reserved visibility status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Tag visibility: criteria mode hides mood namespace tags.
	req = httptest.NewRequest(http.MethodPost, "/api/v1/tags/visibility", strings.NewReader(`{"hidden":true,"namespace":"mood","weightLt":5}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"updated":1`) {
		t.Fatalf("criteria visibility status=%d body=%s", rec.Code, rec.Body.String())
	}
}
