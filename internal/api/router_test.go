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
	"strings"
	"sync"
	"testing"
	"time"

	"nana/internal/archive"
	"nana/internal/httputil"
	"nana/internal/jobs"
	"nana/internal/library"
	"nana/internal/metadata"
	"nana/internal/model"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
)

func setupTestAPI(t *testing.T) (*http.ServeMux, string) {
	mux, contentDir, _ := setupTestServer(t)
	return mux, contentDir
}

func setupTestServer(t *testing.T) (*http.ServeMux, string, *Server) {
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

	runner := jobs.NewRunner(st)
	t.Cleanup(runner.Close)

	sc := scanner.New(scanner.Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})
	t.Cleanup(sc.Close)

	lib := library.New(library.Options{
		Root:      sc.Root(),
		Store:     st,
		Pool:      pool,
		Thumbs:    tm,
		Extractor: ext,
		Scanner:   sc,
		Jobs:      runner,
		Workers:   2,
	})

	srv := NewServer(st, pool, tm, lib)
	mux := http.NewServeMux()
	srv.Register(mux)
	return mux, contentDir, srv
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

	// 1. Upload CBZ via multipart POST /api/v1/archives
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, err := mw.CreateFormFile("file", "[テスト堂 (テスト作家)] テスト漫画 第1巻.cbz")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	_, _ = fw.Write(makeCBZBytes(t))
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, "/api/v1/archives", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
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
	mux.ServeHTTP(sRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives?filter=artist:%E3%83%86%E3%82%B9%E3%83%88%E4%BD%9C%E5%AE%B6$", nil))
	if sRec.Code != http.StatusOK {
		t.Fatalf("search status=%d", sRec.Code)
	}
	var searchRes struct {
		Items []model.Archive `json:"items"`
		Total int             `json:"total"`
	}
	if err := json.Unmarshal(sRec.Body.Bytes(), &searchRes); err != nil || len(searchRes.Items) != 1 {
		t.Fatalf("search failed: err=%v len=%d body=%s", err, len(searchRes.Items), sRec.Body.String())
	}
	if searchRes.Items[0].Title != "テスト漫画 第1巻" {
		t.Fatalf("unexpected extracted title: %q", searchRes.Items[0].Title)
	}

	// 3. Get files + stream page 1 + check ETag 304
	fRec := httptest.NewRecorder()
	mux.ServeHTTP(fRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+upResp.ID+"/pages", nil))
	var filesRes struct {
		Pages []model.PageItem `json:"pages"`
	}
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
	mux.ServeHTTP(tRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+upResp.ID+"/thumbnail", nil))
	if tRec.Code != http.StatusOK || tRec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("cover thumb failed: code=%d ct=%q", tRec.Code, tRec.Header().Get("Content-Type"))
	}
	coverETag := tRec.Header().Get("ETag")
	if coverETag == "" {
		t.Fatalf("expected non-empty cover ETag")
	}
	tReq304 := httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+upResp.ID+"/thumbnail", nil)
	tReq304.Header.Set("If-None-Match", coverETag)
	tRec304 := httptest.NewRecorder()
	mux.ServeHTTP(tRec304, tReq304)
	if tRec304.Code != http.StatusNotModified {
		t.Fatalf("expected cover 304 Not Modified, got %d", tRec304.Code)
	}

	ptRec := httptest.NewRecorder()
	mux.ServeHTTP(ptRec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+upResp.ID+"/thumbnail?page=2", nil))
	if ptRec.Code != http.StatusOK || ptRec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("page thumb failed: code=%d ct=%q", ptRec.Code, ptRec.Header().Get("Content-Type"))
	}

	// 5. Extract metadata preview endpoint
	emRec := httptest.NewRecorder()
	emReq := httptest.NewRequest(http.MethodPost, "/api/v1/archives/"+upResp.ID+"/extract-metadata", strings.NewReader(`{"apply":false}`))
	emReq.Header.Set("Content-Type", "application/json")
	mux.ServeHTTP(emRec, emReq)
	if emRec.Code != http.StatusOK {
		t.Fatalf("extract-metadata failed: code=%d body=%s", emRec.Code, emRec.Body.String())
	}

	// 6. Online SQLite backup download
	bRec := httptest.NewRecorder()
	mux.ServeHTTP(bRec, httptest.NewRequest(http.MethodGet, "/api/v1/system/backup", nil))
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

			req := httptest.NewRequest(http.MethodPost, "/api/v1/archives", &body)
			req.Header.Set("Content-Type", mw.FormDataContentType())
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusCreated {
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
			mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/system/backup", nil))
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
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("search status=%d", rec.Code)
				}
			case 1:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/tags", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("stats status=%d", rec.Code)
				}
			case 2:
				req := httptest.NewRequest(http.MethodPost, "/api/v1/tags/previews", bytes.NewBufferString(`{"tags":["artist:author","batch_0"],"limit":4}`))
				req.Header.Set("Content-Type", "application/json")
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK {
					t.Errorf("tag previews status=%d", rec.Code)
				}
			case 3:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arcID+"/thumbnail", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("thumbnail status=%d", rec.Code)
				}
			case 4:
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arcID+"/pages/1", nil))
				if rec.Code != http.StatusOK {
					t.Errorf("page status=%d", rec.Code)
				}
			case 5:
				rec := httptest.NewRecorder()
				req := httptest.NewRequest(http.MethodPatch, "/api/v1/archives/"+arcID, strings.NewReader(`{"progress":1}`))
				req.Header.Set("Content-Type", "application/json")
				mux.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK {
					t.Errorf("progress status=%d", rec.Code)
				}
			}
		}(i)
	}
	mixWG.Wait()
}

func TestSearchAndRandomQueryValidation(t *testing.T) {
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

	type listResp struct {
		Items []model.Archive `json:"items"`
		Total int             `json:"total"`
	}
	// Omitted limit falls back to the server default (ArchivesPerPage=10).
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("list status=%d body=%s", rec.Code, rec.Body.String())
	}
	var lr listResp
	if err := json.Unmarshal(rec.Body.Bytes(), &lr); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if len(lr.Items) != 10 || lr.Total != 12 {
		t.Fatalf("default limit len=%d total=%d, want 10/12", len(lr.Items), lr.Total)
	}
	// Invalid limits are rejected by schema validation (strict v1), not clamped.
	for _, q := range []string{"limit=-1", "limit=999999999", "bogus=1"} {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives?"+q, nil))
		if rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("%s status=%d, want 422 body=%s", q, rec.Code, rec.Body.String())
		}
	}
	// Random: omitted count defaults to 10; invalid counts are rejected.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/random", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("random status=%d body=%s", rec.Code, rec.Body.String())
	}
	var rr listResp
	if err := json.Unmarshal(rec.Body.Bytes(), &rr); err != nil {
		t.Fatalf("decode random: %v", err)
	}
	if len(rr.Items) != 10 || rr.Total != 12 {
		t.Fatalf("default random len=%d total=%d, want 10/12", len(rr.Items), rr.Total)
	}
	for _, q := range []string{"count=-5", "count=999999999"} {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/random?"+q, nil))
		if rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("%s status=%d, want 422 body=%s", q, rec.Code, rec.Body.String())
		}
	}
}

func TestImageFolderEndToEndAPI(t *testing.T) {
	mux, contentDir := setupTestAPI(t)

	// Create a leaf image folder with 2 JPEGs and 1 non-image file to verify safe deletion.
	folderDir := filepath.Join(contentDir, "AuthorX", "[CircleX] Folder Story")
	if err := os.MkdirAll(folderDir, 0o755); err != nil {
		t.Fatalf("mkdir folder: %v", err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 120, 180))
	for y := 0; y < 180; y++ {
		for x := 0; x < 120; x++ {
			img.SetRGBA(x, y, color.RGBA{40, 140, 220, 255})
		}
	}
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}
	if err := os.WriteFile(filepath.Join(folderDir, "001.jpg"), jpg.Bytes(), 0o644); err != nil {
		t.Fatalf("write 001: %v", err)
	}
	if err := os.WriteFile(filepath.Join(folderDir, "002.jpg"), jpg.Bytes(), 0o644); err != nil {
		t.Fatalf("write 002: %v", err)
	}
	keepNote := filepath.Join(folderDir, "keep.txt")
	if err := os.WriteFile(keepNote, []byte("do not delete"), 0o644); err != nil {
		t.Fatalf("write keep.txt: %v", err)
	}

	// 1. Trigger scan via API and wait for job completion.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/library/scan", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("scan status=%d body=%s", rec.Code, rec.Body.String())
	}
	var scanResp struct {
		ID int64 `json:"id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &scanResp); err != nil || scanResp.ID <= 0 {
		t.Fatalf("invalid scan response: %s", rec.Body.String())
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/jobs/%d", scanResp.ID), nil))
		var js struct {
			State string `json:"state"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &js)
		if js.State == "finished" {
			break
		}
		if js.State == "failed" || time.Now().After(deadline) {
			t.Fatalf("scan job did not finish: %+v", js)
		}
		time.Sleep(20 * time.Millisecond)
	}

	// 2. Search returns the folder archive with extension="dir" and pageCount=2.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives?filter=Folder", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("search status=%d", rec.Code)
	}
	var searchRes struct {
		Items []model.Archive `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &searchRes); err != nil {
		t.Fatalf("decode search: %v", err)
	}
	if len(searchRes.Items) != 1 || searchRes.Items[0].Extension != archive.DirExtension || searchRes.Items[0].PageCount != 2 {
		t.Fatalf("unexpected search data: %+v", searchRes.Items)
	}
	arcID := searchRes.Items[0].ID

	// 3. List pages and stream page 1 with ETag / 304.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arcID+"/pages", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("files status=%d body=%s", rec.Code, rec.Body.String())
	}
	var filesRes struct {
		Pages []model.PageItem `json:"pages"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &filesRes); err != nil || len(filesRes.Pages) != 2 {
		t.Fatalf("unexpected filesRes: err=%v pages=%+v", err, filesRes.Pages)
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, filesRes.Pages[0].URL, nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/jpeg" || !bytes.Equal(rec.Body.Bytes(), jpg.Bytes()) {
		t.Fatalf("page status=%d ct=%s len=%d", rec.Code, rec.Header().Get("Content-Type"), rec.Body.Len())
	}
	etag := rec.Header().Get("ETag")
	req304 := httptest.NewRequest(http.MethodGet, filesRes.Pages[0].URL, nil)
	req304.Header.Set("If-None-Match", etag)
	rec304 := httptest.NewRecorder()
	mux.ServeHTTP(rec304, req304)
	if rec304.Code != http.StatusNotModified {
		t.Fatalf("expected 304, got %d", rec304.Code)
	}

	// 4. Cover thumbnail generates WebP.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arcID+"/thumbnail", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("thumb status=%d ct=%s", rec.Code, rec.Header().Get("Content-Type"))
	}

	// 5. Download streams an on-the-fly CBZ (ZIP) containing both pages.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+arcID+"/download", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/vnd.comicbook+zip" {
		t.Fatalf("download status=%d ct=%s", rec.Code, rec.Header().Get("Content-Type"))
	}
	zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil || len(zr.File) != 2 || zr.File[0].Name != "001.jpg" || zr.File[1].Name != "002.jpg" {
		t.Fatalf("downloaded CBZ invalid: err=%v count=%d", err, len(zr.File))
	}

	// 6. Delete safely removes images while preserving non-image keep.txt and directory.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/api/v1/archives/"+arcID, nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("delete status=%d body=%s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(filepath.Join(folderDir, "001.jpg")); !os.IsNotExist(err) {
		t.Fatalf("expected 001.jpg to be removed")
	}
	if _, err := os.Stat(keepNote); err != nil {
		t.Fatalf("expected keep.txt to remain after safe folder delete: %v", err)
	}
}

func TestSystemDashboardJobsCacheAndMissingAPI(t *testing.T) {
	mux, contentDir := setupTestAPI(t)

	// Create two dummy CBZ archives.
	createDummyCBZ := func(name string, shade uint8) string {
		p := filepath.Join(contentDir, name)
		img := image.NewRGBA(image.Rect(0, 0, 80, 120))
		for y := 0; y < 120; y++ {
			for x := 0; x < 80; x++ {
				img.SetRGBA(x, y, color.RGBA{shade, 100, 180, 255})
			}
		}
		var jpg bytes.Buffer
		_ = jpeg.Encode(&jpg, img, &jpeg.Options{Quality: 80})
		f, err := os.Create(p)
		if err != nil {
			t.Fatalf("create cbz: %v", err)
		}
		zw := zip.NewWriter(f)
		w, _ := zw.Create("001.jpg")
		_, _ = w.Write(jpg.Bytes())
		_ = zw.Close()
		_ = f.Close()
		return p
	}

	p1 := createDummyCBZ("[Author1] Book Alpha.cbz", 60)
	p2 := createDummyCBZ("[Author2] Book Beta.cbz", 140)
	_ = p1

	waitJob := func(jobID int64) struct {
		State string `json:"state"`
	} {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for {
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/jobs/%d", jobID), nil))
			var js struct {
				State string `json:"state"`
			}
			_ = json.Unmarshal(rec.Body.Bytes(), &js)
			if js.State == "finished" || js.State == "failed" || js.State == "cancelled" {
				return js
			}
			if time.Now().After(deadline) {
				t.Fatalf("job %d timed out: %+v", jobID, js)
			}
			time.Sleep(15 * time.Millisecond)
		}
	}

	// 1. Scan both files via API.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/library/scan", nil))
	var scanResp struct {
		ID             int64 `json:"id"`
		AlreadyRunning bool  `json:"already_running"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &scanResp); err != nil || scanResp.ID <= 0 {
		t.Fatalf("scan response invalid: %s", rec.Body.String())
	}
	if js := waitJob(scanResp.ID); js.State != "finished" {
		t.Fatalf("scan job failed: %+v", js)
	}

	// 2. Fetch archives and warm cover + page thumbnail for first archive.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives?sort=title&order=asc", nil))
	var sr struct {
		Items []model.Archive `json:"items"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &sr)
	if len(sr.Items) != 2 {
		t.Fatalf("expected 2 archives, got %d body=%s", len(sr.Items), rec.Body.String())
	}
	alphaID := sr.Items[0].ID
	betaID := sr.Items[1].ID

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+alphaID+"/thumbnail", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("cover thumb status=%d", rec.Code)
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+alphaID+"/thumbnail?page=1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("page thumb status=%d", rec.Code)
	}

	// 3. Verify GET /api/v1/system/status reports 2 archives, 1 cover, 1 missing cover, 1 page cache.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/system/status", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status code=%d body=%s", rec.Code, rec.Body.String())
	}
	var sys systemStatusDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &sys); err != nil {
		t.Fatalf("decode system status: %v", err)
	}
	if sys.TotalArchives != 2 || sys.MissingArchives != 0 || sys.CoversCount != 1 || sys.MissingCoversCount != 1 || sys.PageCacheCount != 1 {
		t.Fatalf("unexpected system status: %+v", sys)
	}
	if sys.DBBytes <= 0 || sys.CoversBytes <= 0 || sys.PageCacheBytes <= 0 || sys.RulesCount <= 0 {
		t.Fatalf("expected positive storage/rules counters: %+v", sys)
	}

	// 4. Verify GET /api/v1/jobs and POST /api/v1/jobs/{id}/cancel on finished job returns 409.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/jobs?limit=10", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("jobs list status=%d", rec.Code)
	}
	var jobsResp struct {
		Items []jobDTO `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &jobsResp); err != nil || len(jobsResp.Items) != 1 || jobsResp.Items[0].ID != scanResp.ID {
		t.Fatalf("unexpected jobsResp: %s", rec.Body.String())
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/v1/jobs/%d/cancel", scanResp.ID), nil))
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 canceling finished job, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 5. Clear page thumbnail cache and reject invalid cache target.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/system/cache/clear", strings.NewReader(`{"target":"bogus"}`)))
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for invalid cache target, got %d (%s)", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/system/cache/clear", strings.NewReader(`{"target":"pageThumbs"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("clear page cache status=%d body=%s", rec.Code, rec.Body.String())
	}
	var clearRes cacheClearResultDTO
	_ = json.Unmarshal(rec.Body.Bytes(), &clearRes)
	if clearRes.RemovedFiles != 1 || clearRes.FreedBytes <= 0 {
		t.Fatalf("unexpected clearRes: %+v", clearRes)
	}

	// 6. Remove Book Beta on disk and rescan -> appears in /api/v1/missing-archives.
	if err := os.Remove(p2); err != nil {
		t.Fatalf("remove p2: %v", err)
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/library/scan", nil))
	_ = json.Unmarshal(rec.Body.Bytes(), &scanResp)
	if js := waitJob(scanResp.ID); js.State != "finished" {
		t.Fatalf("rescan after remove failed: %+v", js)
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/missing-archives", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("missing list status=%d", rec.Code)
	}
	var missingResp struct {
		Items []model.MissingArchive `json:"items"`
		Total int                    `json:"total"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &missingResp)
	if missingResp.Total != 1 || missingResp.Items[0].ID != betaID {
		t.Fatalf("unexpected missingResp: %+v", missingResp)
	}

	// Deleting active archive via missing endpoint must return 404 and keep it intact.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/api/v1/missing-archives/"+alphaID, nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 deleting active archive via missing endpoint, got %d", rec.Code)
	}

	// Purge missing via POST /api/v1/missing-archives/purge.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/missing-archives/purge", strings.NewReader(`{"all":true}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("purge all missing status=%d body=%s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/missing-archives", nil))
	_ = json.Unmarshal(rec.Body.Bytes(), &missingResp)
	if missingResp.Total != 0 {
		t.Fatalf("expected 0 missing after purge, got %d", missingResp.Total)
	}

	// Verify removed legacy alias and retired collection/tankoubon routes return 404.
	for _, tc := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/shinobu"},
		{http.MethodPost, "/api/shinobu/rescan"},
		{http.MethodPost, "/api/shinobu/restart"},
		{http.MethodGet, "/api/minion/1"},
		{http.MethodGet, "/api/minion/1/detail"},
		{http.MethodDelete, "/api/search/cache"},
		{http.MethodPost, "/api/regen_thumbs"},
		{http.MethodGet, "/api/categories"},
		{http.MethodGet, "/api/tankoubons"},
	} {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("expected 404 for removed route %s %s, got %d", tc.method, tc.path, rec.Code)
		}
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/library/regen-thumbs", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("POST regen-thumbs status=%d body=%s", rec.Code, rec.Body.String())
	}
	var regenResp struct {
		ID int64 `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &regenResp)
	if js := waitJob(regenResp.ID); js.State != "finished" {
		t.Fatalf("regen-thumbs job failed: %+v", js)
	}
}

func TestMatchesETag(t *testing.T) {
	if !httputil.MatchesETag(`"abc"`, `"abc"`) {
		t.Fatal("exact match failed")
	}
	if !httputil.MatchesETag(`W/"abc"`, `"abc"`) {
		t.Fatal("weak match failed")
	}
	if !httputil.MatchesETag(`"x", W/"abc", "y"`, `"abc"`) {
		t.Fatal("comma list match failed")
	}
	if !httputil.MatchesETag(`*`, `"abc"`) {
		t.Fatal("wildcard match failed")
	}
	if httputil.MatchesETag(`"other"`, `"abc"`) {
		t.Fatal("unexpected match")
	}
}

func TestFavoriteAndCategorySearchAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)

	upload := func(filename, tags string) string {
		t.Helper()
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		fw, err := mw.CreateFormFile("file", filename)
		if err != nil {
			t.Fatalf("CreateFormFile: %v", err)
		}
		_, _ = fw.Write(makeCBZBytes(t))
		if tags != "" {
			_ = mw.WriteField("tags", tags)
		}
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/archives", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("upload %s status=%d body=%s", filename, rec.Code, rec.Body.String())
		}
		var resp struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		return resp.ID
	}

	id1 := upload("BookOne.cbz", "category:comics, artist:alpha")
	id2 := upload("BookTwo.cbz", "category:artbooks, artist:beta")

	patch := func(id, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/archives/"+id, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// Favorite ON for id1 via PATCH; response is the updated archive resource.
	rec := patch(id1, `{"isFavorite":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch favorite status=%d body=%s", rec.Code, rec.Body.String())
	}
	var favArc model.Archive
	if err := json.Unmarshal(rec.Body.Bytes(), &favArc); err != nil || !favArc.IsFavorite || favArc.FavoritedAt == 0 {
		t.Fatalf("unexpected favorite patch response: err=%v arc=%+v body=%s", err, favArc, rec.Body.String())
	}

	type listResp struct {
		Items []model.Archive `json:"items"`
	}
	search := func(query string) listResp {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives?"+query, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("search %s status=%d body=%s", query, rec.Code, rec.Body.String())
		}
		var lr listResp
		_ = json.Unmarshal(rec.Body.Bytes(), &lr)
		return lr
	}

	favs := search("favoriteOnly=true")
	if len(favs.Items) != 1 || favs.Items[0].ID != id1 || !favs.Items[0].IsFavorite {
		t.Fatalf("unexpected favoriteOnly result: %+v", favs.Items)
	}
	cats := search("category=artbooks")
	if len(cats.Items) != 1 || cats.Items[0].ID != id2 {
		t.Fatalf("unexpected category result: %+v", cats.Items)
	}

	rec = patch(id1, `{"isFavorite":false}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("unfavorite status=%d body=%s", rec.Code, rec.Body.String())
	}
	favs = search("favoriteOnly=true")
	if len(favs.Items) != 0 {
		t.Fatalf("expected 0 favorites after patch, got %d", len(favs.Items))
	}
}
