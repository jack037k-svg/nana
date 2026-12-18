package api

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"

	"nana/internal/model"
)

func uploadViaV1(t *testing.T, mux *http.ServeMux, filename, tags string) string {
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
	if resp.ID == "" {
		t.Fatalf("upload response missing id: %s", rec.Body.String())
	}
	return resp.ID
}

func getArchiveV1(t *testing.T, mux *http.ServeMux, id string) model.Archive {
	t.Helper()
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+id, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("get archive %s status=%d body=%s", id, rec.Code, rec.Body.String())
	}
	var arc model.Archive
	if err := json.Unmarshal(rec.Body.Bytes(), &arc); err != nil {
		t.Fatalf("decode archive: %v", err)
	}
	return arc
}

func tagSet(arc model.Archive) map[string]bool {
	m := map[string]bool{}
	for _, tg := range arc.Tags {
		m[tg.Raw] = true
	}
	return m
}

func TestBatchTagsAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)
	id1 := uploadViaV1(t, mux, "BatchOne.cbz", "artist:Alpha, fantasy")
	id2 := uploadViaV1(t, mux, "BatchTwo.cbz", "artist:Alpha")

	// Suppress fantasy on id1 via single PATCH (auto -> suppressed when omitted).
	patchReq := httptest.NewRequest(http.MethodPatch, "/api/v1/archives/"+id1, strings.NewReader(`{"tags":["artist:Alpha"]}`))
	patchReq.Header.Set("Content-Type", "application/json")
	patchRec := httptest.NewRecorder()
	mux.ServeHTTP(patchRec, patchReq)
	if patchRec.Code != http.StatusOK {
		t.Fatalf("patch suppress status=%d body=%s", patchRec.Code, patchRec.Body.String())
	}
	if tagSet(getArchiveV1(t, mux, id1))["fantasy"] {
		t.Fatalf("fantasy should be suppressed after patch")
	}

	// Batch: id1 re-adds fantasy (suppressed -> manual) and adds origin:x;
	// id2 removes artist:Alpha (auto -> suppressed) and adds origin:x.
	batchReq := httptest.NewRequest(http.MethodPost, "/api/v1/archives/batch-tags", strings.NewReader(
		`{"updates":[{"id":"`+id1+`","add":["fantasy","origin:x"]},{"id":"`+id2+`","add":["origin:x"],"remove":["artist:Alpha"]}]}`))
	batchReq.Header.Set("Content-Type", "application/json")
	batchRec := httptest.NewRecorder()
	mux.ServeHTTP(batchRec, batchReq)
	if batchRec.Code != http.StatusOK {
		t.Fatalf("batch-tags status=%d body=%s", batchRec.Code, batchRec.Body.String())
	}
	var batchResp struct {
		Updated int `json:"updated"`
	}
	_ = json.Unmarshal(batchRec.Body.Bytes(), &batchResp)
	if batchResp.Updated != 2 {
		t.Fatalf("updated=%d, want 2 body=%s", batchResp.Updated, batchRec.Body.String())
	}
	t1 := tagSet(getArchiveV1(t, mux, id1))
	if !t1["fantasy"] || !t1["origin:x"] || !t1["artist:Alpha"] {
		t.Fatalf("id1 tags wrong: %v", t1)
	}
	t2 := tagSet(getArchiveV1(t, mux, id2))
	if t2["artist:Alpha"] || !t2["origin:x"] {
		t.Fatalf("id2 tags wrong: %v", t2)
	}

	// Atomicity: unknown ID rejects the whole batch with a coded problem.
	atomicReq := httptest.NewRequest(http.MethodPost, "/api/v1/archives/batch-tags", strings.NewReader(
		`{"updates":[{"id":"`+id1+`","add":["tag:nope"]},{"id":"0000000000000000","add":["tag:x"]}]}`))
	atomicReq.Header.Set("Content-Type", "application/json")
	atomicRec := httptest.NewRecorder()
	mux.ServeHTTP(atomicRec, atomicReq)
	if atomicRec.Code != http.StatusNotFound || !strings.Contains(atomicRec.Body.String(), `"code":"archive_not_found"`) {
		t.Fatalf("atomic batch status=%d body=%s", atomicRec.Code, atomicRec.Body.String())
	}
	if tagSet(getArchiveV1(t, mux, id1))["tag:nope"] {
		t.Fatalf("batch was not atomic: tag:nope stuck")
	}

	// Validation: reserved namespace and duplicate ids are rejected.
	for name, body := range map[string]string{
		"date_added": `{"updates":[{"id":"` + id1 + `","add":["date_added:123"]}]}`,
		"duplicate":  `{"updates":[{"id":"` + id1 + `","add":["tag:a"]},{"id":"` + id1 + `","add":["tag:b"]}]}`,
		"overlap":    `{"updates":[{"id":"` + id1 + `","add":["tag:a"],"remove":["tag:a"]}]}`,
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/archives/batch-tags", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest && rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("%s: status=%d body=%s, want 4xx validation", name, rec.Code, rec.Body.String())
		}
	}
}

func TestMergeTagsAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)
	id1 := uploadViaV1(t, mux, "MergeOne.cbz", "artist:Alpha, character:OldHero")
	id2 := uploadViaV1(t, mux, "MergeTwo.cbz", "artist:Alpha, character:Hero")

	if !tagSet(getArchiveV1(t, mux, id1))["character:OldHero"] {
		t.Fatalf("setup: id1 should carry character:OldHero")
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/tags/merge", strings.NewReader(
		`{"sources":["character:OldHero"],"target":"character:Hero"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("merge status=%d body=%s", rec.Code, rec.Body.String())
	}
	var mergeResp struct {
		UpdatedArchives int `json:"updatedArchives"`
		MergedTags      int `json:"mergedTags"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &mergeResp)
	if mergeResp.UpdatedArchives != 1 || mergeResp.MergedTags != 1 {
		t.Fatalf("merge resp=%+v, want updatedArchives=1 mergedTags=1 body=%s", mergeResp, rec.Body.String())
	}

	t1 := tagSet(getArchiveV1(t, mux, id1))
	if t1["character:OldHero"] || !t1["character:Hero"] {
		t.Fatalf("id1 tags after merge wrong: %v", t1)
	}
	if !tagSet(getArchiveV1(t, mux, id2))["character:Hero"] {
		t.Fatalf("id2 should still carry character:Hero")
	}

	// Validation: reserved namespace, self-merge, and comma in entry rejected.
	for name, body := range map[string]string{
		"reserved target": `{"sources":["character:Hero"],"target":"date_added:123"}`,
		"reserved source": `{"sources":["date_added:123"],"target":"character:Hero"}`,
		"self merge":      `{"sources":["character:Hero"],"target":"character:hero"}`,
		"comma entry":     `{"sources":["character:Hero,character:OldHero"],"target":"character:Hero"}`,
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/tags/merge", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest && rec.Code != http.StatusUnprocessableEntity {
			t.Fatalf("%s: status=%d body=%s, want 4xx validation", name, rec.Code, rec.Body.String())
		}
	}
}

func TestPatchStructuredTagsAndProblemShape(t *testing.T) {
	mux, _, srv := setupTestServer(t)
	id := uploadViaV1(t, mux, "PatchBook.cbz", "artist:Alpha")

	req := httptest.NewRequest(http.MethodPatch, "/api/v1/archives/"+id, strings.NewReader(
		`{"tags":["artist:Beta","tag with spaces"],"progress":1,"isNew":true}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch status=%d body=%s", rec.Code, rec.Body.String())
	}
	var arc model.Archive
	if err := json.Unmarshal(rec.Body.Bytes(), &arc); err != nil {
		t.Fatalf("decode patched archive: %v", err)
	}
	tags := tagSet(arc)
	if !tags["artist:Beta"] || !tags["tag with spaces"] || tags["artist:Alpha"] {
		t.Fatalf("patched tags wrong: %v", arc.Tags)
	}
	if arc.Progress != 1 || !arc.IsNew {
		t.Fatalf("patched progress/isNew wrong: progress=%d isNew=%v body=%s", arc.Progress, arc.IsNew, rec.Body.String())
	}

	// Missing archive returns RFC9457 problem with a stable code.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/0000000000000000", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("missing archive status=%d body=%s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/problem+json") {
		t.Fatalf("missing archive content-type=%q body=%s", ct, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"code":"archive_not_found"`) {
		t.Fatalf("missing archive body lacks code: %s", rec.Body.String())
	}

	// humatest.Wrap over the real humago adapter.
	api := humatest.Wrap(t, srv.api)
	resp := api.Get("/api/v1/health")
	if resp.Code != http.StatusOK || !strings.Contains(resp.Body.String(), `"status":"ok"`) {
		t.Fatalf("humatest health status=%d body=%s", resp.Code, resp.Body.String())
	}
}

func TestV1BoundaryBehaviors(t *testing.T) {
	mux, _, srv := setupTestServer(t)
	id := uploadViaV1(t, mux, "Boundary.cbz", "artist:Alpha")

	// Extract-metadata accepts an empty body (preview, not applied).
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/archives/"+id+"/extract-metadata", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"applied":false`) {
		t.Fatalf("extract empty body status=%d body=%s", rec.Code, rec.Body.String())
	}

	// PATCH with an empty (ignored) title still applies the tag replacement.
	titleBefore := getArchiveV1(t, mux, id).Title
	req := httptest.NewRequest(http.MethodPatch, "/api/v1/archives/"+id, strings.NewReader(`{"title":"","tags":["artist:Beta"]}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch empty title status=%d body=%s", rec.Code, rec.Body.String())
	}
	arc := getArchiveV1(t, mux, id)
	if arc.Title != titleBefore {
		t.Fatalf("empty title must be ignored: before=%q after=%q body=%s", titleBefore, arc.Title, rec.Body.String())
	}
	if !tagSet(arc)["artist:Beta"] {
		t.Fatalf("tags not applied with empty title: %v", arc.Tags)
	}

	// Page thumbnail: no-cache revalidation with a content-derived ETag.
	trec := httptest.NewRecorder()
	mux.ServeHTTP(trec, httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+id+"/thumbnail?page=1", nil))
	if trec.Code != http.StatusOK {
		t.Fatalf("page thumb status=%d body=%s", trec.Code, trec.Body.String())
	}
	if cc := trec.Header().Get("Cache-Control"); cc != "private, no-cache" {
		t.Fatalf("page thumb cache-control=%q, want private, no-cache", cc)
	}
	etag := trec.Header().Get("ETag")
	if etag == "" {
		t.Fatal("page thumb missing ETag")
	}
	treq := httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+id+"/thumbnail?page=1", nil)
	treq.Header.Set("If-None-Match", etag)
	trec304 := httptest.NewRecorder()
	mux.ServeHTTP(trec304, treq)
	if trec304.Code != http.StatusNotModified {
		t.Fatalf("page thumb revalidation status=%d, want 304", trec304.Code)
	}

	// Tampering with the cached thumbnail bytes must invalidate the old ETag.
	if err := os.WriteFile(srv.thumbs.PageThumbPath(id, 1), []byte("tampered-thumb-bytes"), 0o644); err != nil {
		t.Fatalf("tamper thumb cache: %v", err)
	}
	treq2 := httptest.NewRequest(http.MethodGet, "/api/v1/archives/"+id+"/thumbnail?page=1", nil)
	treq2.Header.Set("If-None-Match", etag)
	trec200 := httptest.NewRecorder()
	mux.ServeHTTP(trec200, treq2)
	if trec200.Code != http.StatusOK {
		t.Fatalf("tampered thumb revalidation status=%d, want 200 (stale ETag must not 304)", trec200.Code)
	}
	if got := trec200.Header().Get("ETag"); got == "" || got == etag {
		t.Fatalf("tampered thumb ETag=%q, want a new content-derived ETag (old=%q)", got, etag)
	}

	// Jobs list total is the retained job count even beyond the window.
	srec := httptest.NewRecorder()
	mux.ServeHTTP(srec, httptest.NewRequest(http.MethodPost, "/api/v1/library/scan", nil))
	if srec.Code != http.StatusAccepted && srec.Code != http.StatusOK {
		t.Fatalf("scan launch status=%d body=%s", srec.Code, srec.Body.String())
	}
	lrec := httptest.NewRecorder()
	mux.ServeHTTP(lrec, httptest.NewRequest(http.MethodGet, "/api/v1/jobs?offset=9999&limit=5", nil))
	if lrec.Code != http.StatusOK {
		t.Fatalf("jobs list status=%d body=%s", lrec.Code, lrec.Body.String())
	}
	var jobsResp struct {
		Items []struct {
			ID int64 `json:"id"`
		} `json:"items"`
		Total int `json:"total"`
	}
	if err := json.Unmarshal(lrec.Body.Bytes(), &jobsResp); err != nil {
		t.Fatalf("decode jobs: %v body=%s", err, lrec.Body.String())
	}
	if len(jobsResp.Items) != 0 || jobsResp.Total < 1 {
		t.Fatalf("jobs total semantics wrong: len=%d total=%d body=%s", len(jobsResp.Items), jobsResp.Total, lrec.Body.String())
	}
}

func TestTaggerReconcileAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)
	// "[Alpha] ..." yields auto artist:Alpha via the default path rules;
	// uploaded form tags would become manual instead.
	id := uploadViaV1(t, mux, "[Alpha] Tagger.cbz", "")

	type reconcileResp struct {
		ArchiveID       string   `json:"archiveId"`
		Inserted        []string `json:"inserted"`
		Deleted         []string `json:"deleted"`
		SkippedExisting []string `json:"skippedExisting"`
		Suppressed      []string `json:"suppressed"`
	}
	post := func(path, body string) (int, []byte) {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec.Code, rec.Body.Bytes()
	}

	code, bodyBytes := post("/api/v1/archives/"+id+"/tagger-tags",
		`{"tags":["character:Hero","attribute:glasses","fantasy","artist:Alpha"]}`)
	if code != http.StatusOK {
		t.Fatalf("tagger reconcile status=%d body=%s", code, bodyBytes)
	}
	var res reconcileResp
	if err := json.Unmarshal(bodyBytes, &res); err != nil {
		t.Fatalf("decode reconcile: %v body=%s", err, bodyBytes)
	}
	eq := func(what string, got, want []string) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s = %v, want %v", what, got, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("%s = %v, want %v", what, got, want)
			}
		}
	}
	if res.ArchiveID != id {
		t.Fatalf("archiveId = %q, want %q", res.ArchiveID, id)
	}
	eq("inserted", res.Inserted, []string{"fantasy", "attribute:glasses", "character:Hero"})
	eq("skippedExisting", res.SkippedExisting, []string{"artist:Alpha"})
	eq("suppressed", res.Suppressed, []string{})
	eq("deleted", res.Deleted, []string{})

	// Source is exposed on archive reads; the auto tag stays auto even though
	// it was part of the tagger's desired set. Tags newly created by the
	// tagger start out globally hidden, so they appear in HiddenTags.
	arc := getArchiveV1(t, mux, id)
	srcByRaw := map[string]string{}
	for _, tg := range arc.Tags {
		srcByRaw[tg.Raw] = tg.Source
	}
	hiddenSrcByRaw := map[string]string{}
	for _, tg := range arc.HiddenTags {
		hiddenSrcByRaw[tg.Raw] = tg.Source
	}
	if hiddenSrcByRaw["character:Hero"] != "tagger" || hiddenSrcByRaw["attribute:glasses"] != "tagger" || hiddenSrcByRaw["fantasy"] != "tagger" {
		t.Fatalf("tagger sources wrong (hidden): %v", hiddenSrcByRaw)
	}
	if _, ok := srcByRaw["character:Hero"]; ok {
		t.Fatalf("new tagger tag became visible: %v", srcByRaw)
	}
	if srcByRaw["artist:Alpha"] != "auto" {
		t.Fatalf("artist:Alpha source = %q, want auto (%v)", srcByRaw["artist:Alpha"], srcByRaw)
	}

	// Idempotent: same desired set is a no-op and lists nothing.
	code, bodyBytes = post("/api/v1/archives/"+id+"/tagger-tags",
		`{"tags":["character:Hero","attribute:glasses","fantasy","artist:Alpha"]}`)
	if code != http.StatusOK {
		t.Fatalf("tagger reconcile repeat status=%d body=%s", code, bodyBytes)
	}
	res = reconcileResp{}
	if err := json.Unmarshal(bodyBytes, &res); err != nil {
		t.Fatalf("decode repeat: %v", err)
	}
	eq("repeat inserted", res.Inserted, []string{})
	eq("repeat deleted", res.Deleted, []string{})

	// User explicitly removes the tagger tag "fantasy" via batch remove
	// (tagger -> suppressed); the tagger must not resurrect it. Omission from
	// a replacement list no longer suppresses hidden tags (it preserves them).
	code, bodyBytes = post("/api/v1/archives/batch-tags",
		`{"updates":[{"id":"`+id+`","remove":["fantasy"]}]}`)
	if code != http.StatusOK {
		t.Fatalf("batch remove suppress status=%d body=%s", code, bodyBytes)
	}
	code, bodyBytes = post("/api/v1/archives/"+id+"/tagger-tags",
		`{"tags":["character:Hero","attribute:glasses","fantasy","artist:Alpha"]}`)
	if code != http.StatusOK {
		t.Fatalf("tagger reconcile after suppress status=%d body=%s", code, bodyBytes)
	}
	res = reconcileResp{}
	if err := json.Unmarshal(bodyBytes, &res); err != nil {
		t.Fatalf("decode after suppress: %v", err)
	}
	eq("after suppress inserted", res.Inserted, []string{})
	eq("after suppress suppressed", res.Suppressed, []string{"fantasy"})
	arcAfter := getArchiveV1(t, mux, id)
	if _, ok := tagSet(arcAfter)["fantasy"]; ok {
		t.Fatalf("user-removed tagger tag resurrected visible")
	}
	for _, tg := range arcAfter.HiddenTags {
		if tg.Raw == "fantasy" {
			t.Fatalf("user-removed tagger tag resurrected hidden")
		}
	}

	// Empty desired set deletes only tagger-owned tags.
	code, bodyBytes = post("/api/v1/archives/"+id+"/tagger-tags", `{"tags":[]}`)
	if code != http.StatusOK {
		t.Fatalf("tagger reconcile empty status=%d body=%s", code, bodyBytes)
	}
	res = reconcileResp{}
	if err := json.Unmarshal(bodyBytes, &res); err != nil {
		t.Fatalf("decode empty: %v", err)
	}
	eq("empty deleted", res.Deleted, []string{"attribute:glasses", "character:Hero"})
	if _, ok := tagSet(getArchiveV1(t, mux, id))["artist:Alpha"]; !ok {
		t.Fatalf("auto tag deleted by empty tagger reconcile")
	}

	// Reserved namespace is rejected, unknown archive is 404.
	code, bodyBytes = post("/api/v1/archives/"+id+"/tagger-tags", `{"tags":["date_added:123"]}`)
	if code != http.StatusBadRequest {
		t.Fatalf("date_added status=%d body=%s, want 400", code, bodyBytes)
	}
	code, bodyBytes = post("/api/v1/archives/0000000000000000/tagger-tags", `{"tags":["tag:x"]}`)
	if code != http.StatusNotFound || !strings.Contains(string(bodyBytes), `"code":"archive_not_found"`) {
		t.Fatalf("unknown status=%d body=%s, want 404 archive_not_found", code, bodyBytes)
	}
}

func TestArtistSortAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)
	// Title order (Apple < Zebra) is the opposite of artist order (Alpha < Zulu).
	idZebra := uploadViaV1(t, mux, "Zebra.cbz", "artist:Alpha")
	idApple := uploadViaV1(t, mux, "Apple.cbz", "artist:Zulu")

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/archives?sort=artist&order=asc", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("artist sort status=%d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Items []model.Archive `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil || len(resp.Items) != 2 {
		t.Fatalf("artist sort decode err=%v len=%d body=%s", err, len(resp.Items), rec.Body.String())
	}
	if resp.Items[0].ID != idZebra || resp.Items[1].ID != idApple {
		t.Fatalf("artist sort order wrong: %s, %s (want Alpha-book first)", resp.Items[0].ID, resp.Items[1].ID)
	}
}
