package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"nana/internal/archive"
	"nana/internal/metadata"
	"nana/internal/model"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
)

func setupTestAPI(t *testing.T) (*http.ServeMux, string) {
	t.Helper()
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	if err := os.MkdirAll(contentDir, 0o755); err != nil {
		t.Fatalf("mkdir content: %v", err)
	}

	st, err := store.Open(store.Options{
		DBPath:          filepath.Join(tmp, "nana.db"),
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 100,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	pool := archive.NewPool(16, time.Minute)
	t.Cleanup(pool.Close)

	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	t.Cleanup(tm.Close)

	ext, err := metadata.NewExtractor(metadata.DefaultRulesConfig())
	if err != nil {
		t.Fatalf("metadata.NewExtractor: %v", err)
	}

	sc := scanner.New(scanner.Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})
	t.Cleanup(sc.Close)

	srv := NewServer(st, pool, tm, sc)
	mux := http.NewServeMux()
	srv.Register(mux)
	return mux, contentDir
}

func makeCBZBytes(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 120, 180))
	for y := 0; y < 180; y++ {
		for x := 0; x < 120; x++ {
			img.SetRGBA(x, y, color.RGBA{200, 100, 50, 255})
		}
	}
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}
	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	w1, _ := zw.Create("001.jpg")
	_, _ = w1.Write(jpg.Bytes())
	w2, _ := zw.Create("002.jpg")
	_, _ = w2.Write(jpg.Bytes())
	_ = zw.Close()
	return out.Bytes()
}

func TestEndToEndUploadSearchReadThumbAndBackup(t *testing.T) {
	mux, _ := setupTestAPI(t)

	// 1. Upload CBZ via multipart PUT /api/archives/upload
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("file", "[春風堂 (桜井ハル)] テスト漫画 第1巻.cbz")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write(makeCBZBytes(t))
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPut, "/api/archives/upload", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("upload status=%d body=%s", rec.Code, rec.Body.String())
	}
	var upResp struct {
		Success int    `json:"success"`
		ID      string `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &upResp); err != nil || upResp.ID == "" {
		t.Fatalf("upload decode failed: %v body=%s", err, rec.Body.String())
	}

	// 2. Search returns the uploaded archive with auto-extracted artist tag
	sRec := httptest.NewRecorder()
	mux.ServeHTTP(sRec, httptest.NewRequest(http.MethodGet, "/api/search?filter=artist:%E6%A1%9C%E4%BA%95%E3%83%8F%E3%83%AB$", nil))
	if sRec.Code != http.StatusOK {
		t.Fatalf("search status=%d", sRec.Code)
	}
	var searchRes model.SearchResponse
	if err := json.Unmarshal(sRec.Body.Bytes(), &searchRes); err != nil || len(searchRes.Data) != 1 {
		t.Fatalf("search failed: err=%v len=%d", err, len(searchRes.Data))
	}
	if searchRes.Data[0].Title != "テスト漫画 第1巻" {
		t.Fatalf("unexpected extracted title: %q", searchRes.Data[0].Title)
	}

	// 3. Get files + stream page 1 + check ETag 304
	fRec := httptest.NewRecorder()
	mux.ServeHTTP(fRec, httptest.NewRequest(http.MethodGet, "/api/archives/"+upResp.ID+"/files", nil))
	var filesRes model.FilesResponse
	if err := json.Unmarshal(fRec.Body.Bytes(), &filesRes); err != nil || len(filesRes.Pages) != 2 {
		t.Fatalf("files failed: err=%v pages=%d", err, len(filesRes.Pages))
	}

	pRec := httptest.NewRecorder()
	mux.ServeHTTP(pRec, httptest.NewRequest(http.MethodGet, filesRes.Pages[0].URL, nil))
	if pRec.Code != http.StatusOK || pRec.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("page stream failed: code=%d ct=%q", pRec.Code, pRec.Header().Get("Content-Type"))
	}
	etag := pRec.Header().Get("ETag")
	pReq304 := httptest.NewRequest(http.MethodGet, filesRes.Pages[0].URL, nil)
	pReq304.Header.Set("If-None-Match", etag)
	pRec304 := httptest.NewRecorder()
	mux.ServeHTTP(pRec304, pReq304)
	if pRec304.Code != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified, got %d", pRec304.Code)
	}

	// 4. Cover WebP thumbnail + fast ETag 304 + page 2 WebP thumbnail
	tRec := httptest.NewRecorder()
	mux.ServeHTTP(tRec, httptest.NewRequest(http.MethodGet, "/api/archives/"+upResp.ID+"/thumbnail", nil))
	if tRec.Code != http.StatusOK || tRec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("cover thumb failed: code=%d ct=%q", tRec.Code, tRec.Header().Get("Content-Type"))
	}
	coverETag := tRec.Header().Get("ETag")
	if coverETag == "" {
		t.Fatalf("expected non-empty cover ETag")
	}
	tReq304 := httptest.NewRequest(http.MethodGet, "/api/archives/"+upResp.ID+"/thumbnail", nil)
	tReq304.Header.Set("If-None-Match", coverETag)
	tRec304 := httptest.NewRecorder()
	mux.ServeHTTP(tRec304, tReq304)
	if tRec304.Code != http.StatusNotModified {
		t.Fatalf("expected cover 304 Not Modified, got %d", tRec304.Code)
	}

	ptRec := httptest.NewRecorder()
	mux.ServeHTTP(ptRec, httptest.NewRequest(http.MethodGet, "/api/archives/"+upResp.ID+"/thumbnail?page=2", nil))
	if ptRec.Code != http.StatusOK || ptRec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("page thumb failed: code=%d ct=%q", ptRec.Code, ptRec.Header().Get("Content-Type"))
	}

	// 5. Extract metadata preview endpoint
	emRec := httptest.NewRecorder()
	mux.ServeHTTP(emRec, httptest.NewRequest(http.MethodPost, "/api/archives/"+upResp.ID+"/extract-metadata", nil))
	if emRec.Code != http.StatusOK {
		t.Fatalf("extract-metadata failed: code=%d body=%s", emRec.Code, emRec.Body.String())
	}

	// 6. Online SQLite backup download
	bRec := httptest.NewRecorder()
	mux.ServeHTTP(bRec, httptest.NewRequest(http.MethodGet, "/api/system/backup", nil))
	if bRec.Code != http.StatusOK || bRec.Header().Get("Content-Type") != "application/vnd.sqlite3" || bRec.Body.Len() < 4096 {
		t.Fatalf("system backup failed: code=%d ct=%q len=%d", bRec.Code, bRec.Header().Get("Content-Type"), bRec.Body.Len())
	}
	// Verify downloaded bytes begin with SQLite3 magic header.
	if !bytes.HasPrefix(bRec.Body.Bytes(), []byte("SQLite format 3\x00")) {
		t.Fatalf("backup payload does not have SQLite header")
	}

	// Keep context import used cleanly for future extensions.
	_ = context.Background()
}

func TestConcurrentSameNameUploadBackupAndMixedTraffic(t *testing.T) {
	mux, contentDir := setupTestAPI(t)
	cbzBytes := makeCBZBytes(t)

	// 1. Upload 4 archives concurrently with the exact same filename: all 4 must survive with unique paths.
	const uploads = 4
	uploadedIDs := make([]string, uploads)
	var upWG sync.WaitGroup
	for i := 0; i < uploads; i++ {
		upWG.Add(1)
		go func(idx int) {
			defer upWG.Done()
			var body bytes.Buffer
			mw := multipart.NewWriter(&body)
			fw, err := mw.CreateFormFile("file", "[Author] DuplicateName.cbz")
			if err != nil {
				t.Errorf("CreateFormFile: %v", err)
				return
			}
			_, _ = fw.Write(cbzBytes)
			_ = mw.WriteField("tags", fmt.Sprintf("artist:author, batch_%d", idx))
			_ = mw.Close()

			req := httptest.NewRequest(http.MethodPut, "/api/archives/upload", &body)
			req.Header.Set("Content-Type", mw.FormDataContentType())
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Errorf("upload #%d failed: code=%d body=%s", idx, rec.Code, rec.Body.String())
				return
			}
			var resp struct {
				ID string `json:"id"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil || resp.ID == "" {
				t.Errorf("upload #%d decode failed: %v", idx, err)
				return
			}
			uploadedIDs[idx] = resp.ID
		}(i)
	}
	upWG.Wait()

	// Verify 4 distinct CBZ files exist on disk (no silent overwrite).
	entries, err := os.ReadDir(contentDir)
	if err != nil {
		t.Fatalf("ReadDir contentDir: %v", err)
	}
	cbzCount := 0
	for _, e := range entries {
		if filepath.Ext(e.Name()) == ".cbz" {
			cbzCount++
		}
	}
	if cbzCount != uploads {
		t.Fatalf("expected %d distinct uploaded CBZs on disk, got %d", uploads, cbzCount)
	}

	// 2. Concurrent backups must never collide on temporary filenames.
	var bkWG sync.WaitGroup
	for i := 0; i < 4; i++ {
		bkWG.Add(1)
		go func() {
			defer bkWG.Done()
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/system/backup", nil))
			if rec.Code != http.StatusOK || !bytes.HasPrefix(rec.Body.Bytes(), []byte("SQLite format 3\x00")) {
				t.Errorf("concurrent backup failed: code=%d len=%d", rec.Code, rec.Body.Len())
			}
		}()
	}
	bkWG.Wait()

	// 3. Concurrent mixed API traffic under -race.
	var mixWG sync.WaitGroup
	for i := 0; i < 16; i++ {
		mixWG.Add(1)
		go func(idx int) {
			defer mixWG.Done()
			arcID := uploadedIDs[idx%len(uploadedIDs)]
			switch idx % 6 {
			case 0:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/search?groupby_tanks=true", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("search status=%d", rec.Code)
				}
			case 1:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/database/stats", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("stats status=%d", rec.Code)
				}
			case 2:
				req := httptest.NewRequest(http.MethodPost, "/api/tags/previews", bytes.NewBufferString(`{"tags":["artist:author","batch_0"],"limit":4}`))
				req.Header.Set("Content-Type", "application/json")
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK {
					t.Errorf("tag previews status=%d", rec.Code)
				}
			case 3:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/archives/"+arcID+"/thumbnail", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("thumbnail status=%d", rec.Code)
				}
			case 4:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/archives/"+arcID+"/page?path=001.jpg", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("page status=%d", rec.Code)
				}
			case 5:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/archives/"+arcID+"/progress/1", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("progress status=%d", rec.Code)
				}
			}
		}(i)
	}
	mixWG.Wait()
}

func TestSearchAndRandomQueryLimitClamping(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(store.Options{
		DBPath:          filepath.Join(tmp, "api_bounds.db"),
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 10,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	ctx := context.Background()
	batch := make([]store.UpsertScanInput, 0, 12)
	for i := 0; i < 12; i++ {
		batch = append(batch, store.UpsertScanInput{
			RelPath:     fmt.Sprintf("book_%02d.cbz", i),
			Fingerprint: []byte(fmt.Sprintf("fp_api_%02d", i)),
			FileSize:    1000,
			FileMtimeNs: int64(i + 1),
			Title:       fmt.Sprintf("Book %02d", i),
			Extension:   "cbz",
			PageCount:   10,
			AddedAt:     int64(1700000000 + i),
		})
	}
	if _, err := st.UpsertScannedBatch(ctx, batch); err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	srv := NewServer(st, nil, nil, nil)
	mux := http.NewServeMux()
	srv.Register(mux)

	// Negative length via HTTP falls back to default ArchivesPerPage (10), not all 12.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/search?length=-1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("search length=-1 status=%d", rec.Code)
	}
	var searchRes model.SearchResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &searchRes); err != nil {
		t.Fatalf("decode searchRes: %v", err)
	}
	if len(searchRes.Data) != 10 || searchRes.RecordsFiltered != 12 {
		t.Fatalf("length=-1 len=%d filtered=%d, want len=10 filtered=12", len(searchRes.Data), searchRes.RecordsFiltered)
	}

	// Excessive length via HTTP succeeds safely (clamped to MaxSearchLimit).
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/search?length=999999999", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("search excessive length status=%d", rec.Code)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &searchRes); err != nil {
		t.Fatalf("decode excessive searchRes: %v", err)
	}
	if len(searchRes.Data) != 12 {
		t.Fatalf("excessive length len=%d, want 12", len(searchRes.Data))
	}

	// Excessive random count via HTTP succeeds safely (both groupby_tanks=false and true).
	for _, grouped := range []string{"false", "true"} {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/search/random?count=999999999&groupby_tanks="+grouped, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("random grouped=%s status=%d", grouped, rec.Code)
		}
		var randRes model.RandomResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &randRes); err != nil {
			t.Fatalf("decode randRes: %v", err)
		}
		if len(randRes.Data) != 12 || randRes.RecordsTotal != 12 {
			t.Fatalf("random grouped=%s len=%d total=%d, want 12", grouped, len(randRes.Data), randRes.RecordsTotal)
		}
	}

	// Negative random count falls back to default (10).
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/search/random?count=-5", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("random count=-5 status=%d", rec.Code)
	}
	var randRes model.RandomResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &randRes); err != nil {
		t.Fatalf("decode randRes count=-5: %v", err)
	}
	if len(randRes.Data) != 10 {
		t.Fatalf("random count=-5 len=%d, want 10", len(randRes.Data))
	}
}
