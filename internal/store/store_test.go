package store

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"nana/internal/model"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "nana.db")
	st, err := Open(Options{
		DBPath:          dbPath,
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 100,
	})
	if err != nil {
		t.Fatalf("Open store: %v", err)
	}
	t.Cleanup(func() {
		_ = st.Close()
	})
	return st
}

func TestArchiveLifecycleAndTagProtection(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	fp1 := []byte("0123456789abcdef")
	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath:     "artistA/book1.cbz",
		Fingerprint: fp1,
		FileSize:    1024,
		FileMtimeNs: 100,
		Title:       "星降る街の図書館 第2巻",
		Extension:   "cbz",
		PageCount:   20,
		AddedAt:     1700000000,
		AutoTags: []model.Tag{
			{Raw: "artist:テスト作家", Namespace: "artist", Text: "テスト作家"},
			{Raw: "fantasy", Namespace: "", Text: "fantasy"},
		},
	}})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}
	pubID := ids[0]

	// User removes auto tag "fantasy" and adds manual tag "mystery".
	newTags := "artist:テスト作家, mystery, date_added:1700000000"
	if err := st.UpdateArchiveMetadata(ctx, pubID, nil, &newTags, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata: %v", err)
	}

	// Simulate file move: mark missing then scan at new path with same fingerprint.
	snaps, err := st.LoadScanSnapshots(ctx)
	if err != nil || len(snaps) != 1 {
		t.Fatalf("LoadScanSnapshots: %v len=%d", err, len(snaps))
	}
	if err := st.MarkMissing(ctx, []int64{snaps[0].InternalID}, time.Now().Unix()); err != nil {
		t.Fatalf("MarkMissing: %v", err)
	}
	movedIDs, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath:     "moved/book1_renamed.cbz",
		Fingerprint: fp1,
		FileSize:    1024,
		FileMtimeNs: 200,
		Title:       "Should Not Overwrite",
		Extension:   "cbz",
		PageCount:   20,
		AddedAt:     1700000500,
		AutoTags: []model.Tag{
			{Raw: "artist:テスト作家", Namespace: "artist", Text: "テスト作家"},
			{Raw: "fantasy", Namespace: "", Text: "fantasy"},          // suppressed -> must NOT reappear
			{Raw: "folder:moved", Namespace: "folder", Text: "moved"}, // new auto tag -> should appear
		},
	}})
	if err != nil {
		t.Fatalf("UpsertScannedBatch move: %v", err)
	}
	if movedIDs[0] != pubID {
		t.Fatalf("expected immutable public ID %q preserved after move, got %q", pubID, movedIDs[0])
	}

	arc, err := st.GetArchive(ctx, pubID)
	if err != nil {
		t.Fatalf("GetArchive: %v", err)
	}
	if arc.Filename != "moved/book1_renamed.cbz" {
		t.Fatalf("expected updated relpath, got %q", arc.Filename)
	}
	has := func(raw string) bool {
		for _, tg := range arc.Tags {
			if tg.Raw == raw {
				return true
			}
		}
		return false
	}
	if has("fantasy") {
		t.Fatalf("suppressed auto tag 'fantasy' unexpectedly reappeared: %v", arc.Tags)
	}
	if !has("mystery") || !has("folder:moved") || !has("artist:テスト作家") {
		t.Fatalf("unexpected tags after move: %v", arc.Tags)
	}
}

func TestTitleSourceAutoAndManualProtection(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath:     "comics/Author One/2025-06 Morning Light.cbz",
		Fingerprint: []byte("title-source-fp1"),
		FileSize:    512,
		FileMtimeNs: 100,
		Title:       "2025-06 Morning Light",
		Extension:   "cbz",
		PageCount:   10,
		AddedAt:     1700000000,
	}})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}
	pubID := ids[0]
	rec, err := st.GetArchiveRecord(ctx, pubID)
	if err != nil {
		t.Fatalf("GetArchiveRecord: %v", err)
	}

	// 1. Editing only tags (sending unchanged title like the UI editor does) must keep title_source = 'auto'.
	sameTitle := "2025-06 Morning Light"
	tags := "custom:tag"
	if err := st.UpdateArchiveMetadata(ctx, pubID, &sameTitle, &tags, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata tags only: %v", err)
	}

	// Reapplying rules updates auto title and syncs FTS.
	if _, err := st.ApplyAutoTagsBatch(ctx, []AutoRuleUpdate{{
		InternalID: rec.InternalID,
		Title:      "Morning Light",
		AutoTags:   model.ParseTags("artist:Author One, date:2025-06"),
	}}); err != nil {
		t.Fatalf("ApplyAutoTagsBatch auto title: %v", err)
	}
	arc, err := st.GetArchive(ctx, pubID)
	if err != nil {
		t.Fatalf("GetArchive: %v", err)
	}
	if arc.Title != "Morning Light" {
		t.Fatalf("expected auto title updated to %q, got %q", "Morning Light", arc.Title)
	}
	sr, err := st.Search(ctx, SearchParams{Filter: "Morning Light"})
	if err != nil || sr.RecordsFiltered != 1 {
		t.Fatalf("expected FTS updated for auto title, err=%v count=%d", err, sr.RecordsFiltered)
	}

	// 2. Explicitly editing title marks title_source = 'manual' and protects it from rule reapplication and rescans.
	manualTitle := "Custom Manual Title"
	if err := st.UpdateArchiveMetadata(ctx, pubID, &manualTitle, nil, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata manual title: %v", err)
	}
	if _, err := st.ApplyAutoTagsBatch(ctx, []AutoRuleUpdate{{
		InternalID: rec.InternalID,
		Title:      "Should Not Replace Manual",
		AutoTags:   model.ParseTags("artist:Author One, date:2025-06"),
	}}); err != nil {
		t.Fatalf("ApplyAutoTagsBatch manual title: %v", err)
	}
	arc, err = st.GetArchive(ctx, pubID)
	if err != nil {
		t.Fatalf("GetArchive after manual edit: %v", err)
	}
	if arc.Title != manualTitle {
		t.Fatalf("manual title was overwritten: got %q want %q", arc.Title, manualTitle)
	}
}

func TestSearchNaturalSortCJKAndFilters(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	inputs := []UpsertScanInput{
		{
			RelPath: "vol1.cbz", Fingerprint: []byte("0000000000000001"), Title: "星降る街の図書館 第1巻",
			Extension: "cbz", PageCount: 10, AddedAt: 1700000001,
			AutoTags: model.ParseTags("artist:テスト作家, language:japanese, fantasy, 日常"),
		},
		{
			RelPath: "vol10.cbz", Fingerprint: []byte("0000000000000010"), Title: "星降る街の図書館 第10巻",
			Extension: "cbz", PageCount: 10, AddedAt: 1700000010,
			AutoTags: model.ParseTags("artist:テスト作家, language:japanese, fantasy, sci-fi"),
		},
		{
			RelPath: "vol2.cbz", Fingerprint: []byte("0000000000000002"), Title: "星降る街の図書館 第2巻",
			Extension: "cbz", PageCount: 7, AddedAt: 1700000002,
			AutoTags: model.ParseTags("artist:テスト作家, language:japanese, SF"),
		},
		{
			RelPath: "poems.cbz", Fingerprint: []byte("0000000000000003"), Title: "詩",
			Extension: "cbz", PageCount: 5, AddedAt: 1700000003,
			AutoTags: model.ParseTags("artist:葉月ユウ, language:japanese"),
		},
	}
	ids, err := st.UpsertScannedBatch(ctx, inputs)
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Set vol2 progress to 6/7 (85.7% > 85% -> completed).
	if err := st.UpdateProgress(ctx, ids[2], 6); err != nil {
		t.Fatalf("UpdateProgress: %v", err)
	}

	// 1. Natural sort order: 第1巻 < 第2巻 < 第10巻
	res, err := st.Search(ctx, SearchParams{Filter: "星降る街", SortBy: "title", Order: "asc"})
	if err != nil {
		t.Fatalf("Search CJK 3+: %v", err)
	}
	if len(res.Data) != 3 {
		t.Fatalf("expected 3 results for 星降る街, got %d", len(res.Data))
	}
	if res.Data[0].Title != "星降る街の図書館 第1巻" || res.Data[1].Title != "星降る街の図書館 第2巻" || res.Data[2].Title != "星降る街の図書館 第10巻" {
		t.Fatalf("natural sort failed: %q, %q, %q", res.Data[0].Title, res.Data[1].Title, res.Data[2].Title)
	}

	// 2. 1-char & 2-char CJK/ASCII search fallback.
	res1, err := st.Search(ctx, SearchParams{Filter: "詩"})
	if err != nil || len(res1.Data) != 1 || res1.Data[0].Title != "詩" {
		t.Fatalf("1-char CJK search failed: err=%v len=%d", err, len(res1.Data))
	}
	res2, err := st.Search(ctx, SearchParams{Filter: "SF"})
	if err != nil || len(res2.Data) != 1 || res2.Data[0].ID != ids[2] {
		t.Fatalf("2-char search failed: err=%v len=%d", err, len(res2.Data))
	}

	// 3. Exact tag + negation.
	resNeg, err := st.Search(ctx, SearchParams{Filter: "artist:テスト作家$ -sci-fi$"})
	if err != nil || len(resNeg.Data) != 2 {
		t.Fatalf("exact + negation failed: err=%v len=%d", err, len(resNeg.Data))
	}

	// 4. UntaggedOnly (only artist/language/date_added -> poems.cbz).
	resUntagged, err := st.Search(ctx, SearchParams{UntaggedOnly: true})
	if err != nil || len(resUntagged.Data) != 1 || resUntagged.Data[0].ID != ids[3] {
		t.Fatalf("untaggedonly failed: err=%v len=%d", err, len(resUntagged.Data))
	}

	// 5. HideCompleted (vol2 has 6/7 = 85.7% -> hidden).
	resHide, err := st.Search(ctx, SearchParams{HideCompleted: true})
	if err != nil || len(resHide.Data) != 3 {
		t.Fatalf("hidecompleted failed: err=%v len=%d", err, len(resHide.Data))
	}

	// 6. Favorite toggle.
	favAt, err := st.SetFavorite(ctx, ids[0], true)
	if err != nil || favAt <= 0 {
		t.Fatalf("SetFavorite true: err=%v favAt=%d", err, favAt)
	}
	resFav, err := st.Search(ctx, SearchParams{FavoriteOnly: true})
	if err != nil || resFav.RecordsFiltered != 1 || resFav.Data[0].ID != ids[0] {
		t.Fatalf("favoriteonly failed: err=%v filtered=%d", err, resFav.RecordsFiltered)
	}
	if _, err := st.SetFavorite(ctx, ids[0], false); err != nil {
		t.Fatalf("SetFavorite false: %v", err)
	}

	// 7. Online backup via VACUUM INTO.
	backupPath := filepath.Join(t.TempDir(), "backup.db")
	if err := st.BackupTo(ctx, backupPath); err != nil {
		t.Fatalf("BackupTo: %v", err)
	}
	st2, err := Open(Options{DBPath: backupPath, MaxMemoryMB: 16, ReaderConns: 1})
	if err != nil {
		t.Fatalf("Open backup DB: %v", err)
	}
	defer st2.Close()
	sum, err := st2.GetLibrarySummary(ctx)
	if err != nil || sum.ActiveArchives != 4 {
		t.Fatalf("backup verification failed: err=%v total=%d", err, sum.ActiveArchives)
	}
}

func TestSearchPerformance5000(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping 5000-archive perf test in short mode")
	}
	ctx := context.Background()
	st := openTestStore(t)

	const total = 5000
	batch := make([]UpsertScanInput, 0, 500)
	t0 := time.Now()
	for i := 1; i <= total; i++ {
		fp := []byte(fmt.Sprintf("%016d", i))
		batch = append(batch, UpsertScanInput{
			RelPath:     fmt.Sprintf("artist_%03d/book_%05d.cbz", i%100, i),
			Fingerprint: fp,
			FileSize:    int64(1024 * (10 + i%50)),
			FileMtimeNs: int64(1700000000 + i),
			Title:       fmt.Sprintf("サンプル漫画シリーズ 第%d巻 冒険譚", i),
			Extension:   "cbz",
			PageCount:   int64(20 + i%80),
			AddedAt:     int64(1700000000 + i),
			AutoTags: model.ParseTags(fmt.Sprintf(
				"artist:author_%03d, language:japanese, genre_%02d, ファンタジー, 日常",
				i%100, i%25,
			)),
		})
		if len(batch) == 500 {
			if _, err := st.UpsertScannedBatch(ctx, batch); err != nil {
				t.Fatalf("batch insert: %v", err)
			}
			batch = batch[:0]
		}
	}
	st.Optimize(ctx)
	insertDur := time.Since(t0)

	q0 := time.Now()
	resTag, err := st.Search(ctx, SearchParams{Filter: "artist:author_042$ ファンタジー$", SortBy: "date_added", Order: "desc"})
	tagDur := time.Since(q0)
	if err != nil || resTag.RecordsFiltered != 50 {
		t.Fatalf("5000 tag search failed: err=%v filtered=%d", err, resTag.RecordsFiltered)
	}

	q1 := time.Now()
	resFTS, err := st.Search(ctx, SearchParams{Filter: "冒険譚 -genre_01$", SortBy: "title", Order: "asc"})
	ftsDur := time.Since(q1)
	if err != nil || resFTS.RecordsFiltered != 4800 {
		t.Fatalf("5000 fts search failed: err=%v filtered=%d", err, resFTS.RecordsFiltered)
	}

	q2 := time.Now()
	stats, err := st.TagStats(ctx, 1, true, "")
	statsDur := time.Since(q2)
	if err != nil || len(stats) < 100 {
		t.Fatalf("5000 tag stats failed: err=%v len=%d", err, len(stats))
	}

	q3 := time.Now()
	resFlat, err := st.Search(ctx, SearchParams{SortBy: "date_added", Order: "desc", Limit: 100})
	flatDur := time.Since(q3)
	if err != nil || len(resFlat.Data) != 100 {
		t.Fatalf("5000 flat sort failed: err=%v len=%d", err, len(resFlat.Data))
	}

	q4 := time.Now()
	resRand, err := st.SearchRandom(ctx, SearchParams{}, 10)
	randDur := time.Since(q4)
	if err != nil || len(resRand.Data) != 10 {
		t.Fatalf("5000 random search failed: err=%v len=%d", err, len(resRand.Data))
	}

	t.Logf("5000 archives: insert=%v, flat_sort=%v, tag_search=%v, fts_search=%v, random=%v, tag_stats=%v",
		insertDur, flatDur, tagDur, ftsDur, randDur, statsDur)
}

func TestPartialIndexQueryPlanAndTagStatsCacheIsolation(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{
			RelPath: "a/1.cbz", Fingerprint: []byte("0000000000000001"), Title: "Alpha 1",
			Extension: "cbz", PageCount: 10, AddedAt: 1700000001,
			AutoTags: model.ParseTags("artist:alice, fantasy"),
		},
		{
			RelPath: "a/2.cbz", Fingerprint: []byte("0000000000000002"), Title: "Alpha 2",
			Extension: "cbz", PageCount: 20, AddedAt: 1700000002,
			AutoTags: model.ParseTags("artist:bob, scifi"),
		},
	})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}
	st.Optimize(ctx)

	// 1. Verify partial sort indexes avoid TEMP B-TREE FOR ORDER BY.
	queries := []string{
		`EXPLAIN QUERY PLAN SELECT a.id FROM archives a WHERE a.missing_since = 0 ORDER BY a.title_sort_key ASC, a.id ASC LIMIT 100`,
		`EXPLAIN QUERY PLAN SELECT a.id FROM archives a WHERE a.missing_since = 0 ORDER BY a.added_at DESC, a.title_sort_key ASC, a.id ASC LIMIT 100`,
		`EXPLAIN QUERY PLAN SELECT a.id FROM archives a WHERE a.missing_since = 0 ORDER BY a.last_read_at DESC, a.title_sort_key ASC, a.id ASC LIMIT 100`,
	}
	for _, q := range queries {
		rows, err := st.reader.QueryContext(ctx, q)
		if err != nil {
			t.Fatalf("explain failed: %v", err)
		}
		for rows.Next() {
			var id, parent, notused int
			var detail string
			_ = rows.Scan(&id, &parent, &notused, &detail)
			if detail == "USE TEMP B-TREE FOR ORDER BY" {
				rows.Close()
				t.Fatalf("unexpected TEMP B-TREE for query %s", q)
			}
		}
		rows.Close()
	}

	// 2. Verify UpdateProgress / CreateJob do NOT invalidate TagStats cache.
	if _, err := st.TagStats(ctx, 1, true, ""); err != nil {
		t.Fatalf("TagStats: %v", err)
	}
	genBefore := st.tagStatsGen.Load()
	if err := st.UpdateProgress(ctx, ids[0], 5); err != nil {
		t.Fatalf("UpdateProgress: %v", err)
	}
	if _, err := st.CreateJob(ctx, "test_job"); err != nil {
		t.Fatalf("CreateJob: %v", err)
	}
	if st.tagStatsGen.Load() != genBefore {
		t.Fatalf("TagStats generation unexpectedly bumped on non-tag writes: before=%d after=%d", genBefore, st.tagStatsGen.Load())
	}

	// 3. Verify tag update DOES invalidate TagStats cache.
	newTags := "artist:alice, adventure"
	if err := st.UpdateArchiveMetadata(ctx, ids[0], nil, &newTags, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata: %v", err)
	}
	if st.tagStatsGen.Load() == genBefore {
		t.Fatalf("TagStats generation should bump when tags change")
	}

	// 4. Verify TagStats excludes missing archives (hasMissing != 0 path) and PurgeMissingOlderThan returns purged public IDs.
	snaps, _ := st.LoadScanSnapshots(ctx)
	if err := st.MarkMissing(ctx, []int64{snaps[1].InternalID}, 1000); err != nil {
		t.Fatalf("MarkMissing: %v", err)
	}
	statsWithMissing, err := st.TagStats(ctx, 1, true, "")
	if err != nil {
		t.Fatalf("TagStats with missing archive: %v", err)
	}
	for _, stItem := range statsWithMissing {
		if stItem.Text == "bob" || stItem.Text == "scifi" {
			t.Fatalf("TagStats unexpectedly included tag from missing archive: %+v", stItem)
		}
	}
	purgedIDs, err := st.PurgeMissingOlderThan(ctx, 2000)
	if err != nil || len(purgedIDs) != 1 || purgedIDs[0] != snaps[1].PublicID {
		t.Fatalf("PurgeMissingOlderThan unexpected: ids=%v err=%v", purgedIDs, err)
	}

	// 5. Verify ReleaseMemory works cleanly and subsequent reads succeed.
	st.ReleaseMemory(ctx)
	if _, err := st.GetLibrarySummary(ctx); err != nil {
		t.Fatalf("GetLibrarySummary after ReleaseMemory: %v", err)
	}

	// 6. Verify TagStats query plan avoids scanning archives table (uses covering indexes).
	rows, err := st.reader.QueryContext(ctx, `
		EXPLAIN QUERY PLAN
		SELECT t.namespace, t.name, COUNT(at.archive_id) AS weight
		FROM tags t
		JOIN archive_tags at ON at.tag_id = t.id AND at.source != 'suppressed'
		WHERE at.archive_id NOT IN (SELECT id FROM archives WHERE missing_since > 0)
		GROUP BY t.id
		ORDER BY weight DESC, t.namespace ASC, t.name ASC
	`)
	if err != nil {
		t.Fatalf("explain TagStats: %v", err)
	}
	defer rows.Close()
	sawActiveTagIdx := false
	for rows.Next() {
		var id, parent, notused int
		var detail string
		_ = rows.Scan(&id, &parent, &notused, &detail)
		if strings.Contains(detail, "idx_archive_tags_active_tag") {
			sawActiveTagIdx = true
		}
		if strings.Contains(detail, "AUTOMATIC PARTIAL COVERING INDEX") {
			t.Fatalf("unexpected automatic index scan in TagStats plan: %s", detail)
		}
	}
	if !sawActiveTagIdx {
		t.Fatalf("expected TagStats query plan to use idx_archive_tags_active_tag")
	}
}

func TestFavoriteAndCategorySearchAndSort(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	inputs := []UpsertScanInput{
		{
			RelPath:     "comics/book_01.cbz",
			Fingerprint: []byte("favcatfp00000001"),
			FileSize:    1000,
			FileMtimeNs: 1700000001,
			Title:       "Comic Alpha",
			Extension:   "cbz",
			PageCount:   20,
			AddedAt:     1700000001,
			AutoTags:    model.ParseTags("category:comics, artist:alpha"),
		},
		{
			RelPath:     "comics/book_02.cbz",
			Fingerprint: []byte("favcatfp00000002"),
			FileSize:    1000,
			FileMtimeNs: 1700000002,
			Title:       "Comic Beta",
			Extension:   "cbz",
			PageCount:   20,
			AddedAt:     1700000002,
			AutoTags:    model.ParseTags("category:comics, artist:beta"),
		},
		{
			RelPath:     "artbooks/book_03.cbz",
			Fingerprint: []byte("favcatfp00000003"),
			FileSize:    1000,
			FileMtimeNs: 1700000003,
			Title:       "Artbook Gamma",
			Extension:   "cbz",
			PageCount:   20,
			AddedAt:     1700000003,
			AutoTags:    model.ParseTags("category:artbooks, artist:alpha"),
		},
	}
	ids, err := st.UpsertScannedBatch(ctx, inputs)
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// SetFavorite idempotent on re-enable, and NotFound on missing ID.
	if _, err := st.SetFavorite(ctx, "nonexistent", true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
	fav1, err := st.SetFavorite(ctx, ids[0], true)
	if err != nil || fav1 <= 0 {
		t.Fatalf("SetFavorite 0: err=%v fav1=%d", err, fav1)
	}
	fav1Again, err := st.SetFavorite(ctx, ids[0], true)
	if err != nil || fav1Again != fav1 {
		t.Fatalf("SetFavorite idempotent failed: fav1=%d again=%d err=%v", fav1, fav1Again, err)
	}
	time.Sleep(1100 * time.Millisecond)
	fav2, err := st.SetFavorite(ctx, ids[2], true)
	if err != nil || fav2 <= fav1 {
		t.Fatalf("SetFavorite 2: err=%v fav2=%d fav1=%d", err, fav2, fav1)
	}

	// Sort by favorited desc returns ids[2] then ids[0].
	favRes, err := st.Search(ctx, SearchParams{FavoriteOnly: true, SortBy: "favorited", Order: "desc"})
	if err != nil || len(favRes.Data) != 2 || favRes.Data[0].ID != ids[2] || favRes.Data[1].ID != ids[0] {
		t.Fatalf("favorite sort failed: err=%v data=%+v", err, favRes.Data)
	}

	// is:favorite and -is:favorite tokens
	tokFav, err := st.Search(ctx, SearchParams{Filter: "is:favorite"})
	if err != nil || tokFav.RecordsFiltered != 2 {
		t.Fatalf("is:favorite failed: err=%v filtered=%d", err, tokFav.RecordsFiltered)
	}
	tokNotFav, err := st.Search(ctx, SearchParams{Filter: "-is:favorite"})
	if err != nil || tokNotFav.RecordsFiltered != 1 || tokNotFav.Data[0].ID != ids[1] {
		t.Fatalf("-is:favorite failed: err=%v filtered=%d", err, tokNotFav.RecordsFiltered)
	}

	// Category scope + filter combination
	catRes, err := st.Search(ctx, SearchParams{Category: "COMICS", Filter: "artist:alpha$"})
	if err != nil || catRes.RecordsFiltered != 1 || catRes.Data[0].ID != ids[0] {
		t.Fatalf("category+filter failed: err=%v filtered=%d", err, catRes.RecordsFiltered)
	}

	// SearchRandom with Category & FavoriteOnly
	rnd, err := st.SearchRandom(ctx, SearchParams{Category: "artbooks", FavoriteOnly: true}, 5)
	if err != nil || rnd.RecordsTotal != 1 || rnd.Data[0].ID != ids[2] {
		t.Fatalf("SearchRandom category+favorite failed: err=%v total=%d", err, rnd.RecordsTotal)
	}
}

func TestLegacyBookmarkMigration(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "legacy.db")

	// Create a legacy DB schema with categories, category_archives, tankoubons, tankoubon_archives, and bookmark_link,
	// without favorited_at on archives.
	dsn := buildDSN(dbPath, false, false)
	rawDB, err := openPool(dsn, 16*1024*1024, 1, 1, false)
	if err != nil {
		t.Fatalf("openPool legacy: %v", err)
	}
	legacySQL := `
		CREATE TABLE archives (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			public_id TEXT NOT NULL UNIQUE,
			relpath TEXT NOT NULL UNIQUE,
			fingerprint BLOB NOT NULL,
			file_size INTEGER NOT NULL DEFAULT 0,
			file_mtime_ns INTEGER NOT NULL DEFAULT 0,
			title TEXT NOT NULL,
			title_sort_key TEXT NOT NULL,
			title_source TEXT NOT NULL DEFAULT 'auto',
			summary TEXT NOT NULL DEFAULT '',
			extension TEXT NOT NULL DEFAULT 'cbz',
			page_count INTEGER NOT NULL DEFAULT 0,
			progress INTEGER NOT NULL DEFAULT 0,
			is_new INTEGER NOT NULL DEFAULT 1,
			last_read_at INTEGER NOT NULL DEFAULT 0,
			added_at INTEGER NOT NULL DEFAULT 0,
			thumb_page INTEGER NOT NULL DEFAULT 1,
			thumb_hash TEXT NOT NULL DEFAULT '',
			missing_since INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, search TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE category_archives (category_id TEXT NOT NULL, archive_id INTEGER NOT NULL, added_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (category_id, archive_id));
		CREATE TABLE tankoubons (id TEXT PRIMARY KEY, name TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', tags_raw TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0);
		CREATE TABLE tankoubon_archives (tankoubon_id TEXT NOT NULL, archive_id INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tankoubon_id, archive_id));
		CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

		INSERT INTO archives (id, public_id, relpath, fingerprint, title, title_sort_key) VALUES (1, 'pub1', 'a.cbz', X'01', 'A', 'a');
		INSERT INTO archives (id, public_id, relpath, fingerprint, title, title_sort_key) VALUES (2, 'pub2', 'b.cbz', X'02', 'B', 'b');
		INSERT INTO categories (id, name) VALUES ('SET_FAV', 'Favorites');
		INSERT INTO category_archives (category_id, archive_id, added_at) VALUES ('SET_FAV', 1, 1700001234);
		INSERT INTO app_settings (key, value) VALUES ('bookmark_link', 'SET_FAV');
	`
	if _, err := rawDB.ExecContext(ctx, legacySQL); err != nil {
		_ = rawDB.Close()
		t.Fatalf("seed legacy DB: %v", err)
	}
	_ = rawDB.Close()

	st, err := Open(Options{DBPath: dbPath, MaxMemoryMB: 16, ReaderConns: 1})
	if err != nil {
		t.Fatalf("store.Open migrated DB: %v", err)
	}
	defer st.Close()

	arc1, err := st.GetArchive(ctx, "pub1")
	if err != nil || !arc1.IsFavorite || arc1.FavoritedAt != 1700001234 {
		t.Fatalf("expected pub1 migrated to favorite at 1700001234, got err=%v fav=%v at=%d", err, arc1.IsFavorite, arc1.FavoritedAt)
	}
	arc2, err := st.GetArchive(ctx, "pub2")
	if err != nil || arc2.IsFavorite || arc2.FavoritedAt != 0 {
		t.Fatalf("expected pub2 not favorited, got err=%v fav=%v", err, arc2.IsFavorite)
	}

	// Legacy tables and bookmark_link setting must be removed.
	for _, tbl := range []string{"categories", "category_archives", "tankoubons", "tankoubon_archives"} {
		var exists int
		if err := st.reader.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)`, tbl).Scan(&exists); err != nil || exists != 0 {
			t.Fatalf("expected legacy table %s dropped, exists=%d err=%v", tbl, exists, err)
		}
	}
	var bmExists int
	if err := st.reader.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM app_settings WHERE key='bookmark_link')`).Scan(&bmExists); err != nil || bmExists != 0 {
		t.Fatalf("expected bookmark_link removed, exists=%d err=%v", bmExists, err)
	}
}

func TestConcurrentWALReadWriteAndTagStatsCancel(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	// Pre-canceled context on cold TagStats must fail cleanly.
	preCanceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := st.TagStats(preCanceled, 1, true, ""); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled for pre-canceled TagStats, got %v", err)
	}

	batch := make([]UpsertScanInput, 40)
	for i := range batch {
		batch[i] = UpsertScanInput{
			RelPath:     fmt.Sprintf("rw/book_%03d.cbz", i),
			Fingerprint: []byte(fmt.Sprintf("rwfp%012d", i)),
			FileSize:    int64(2048 + i),
			FileMtimeNs: int64(1700000000 + i),
			Title:       fmt.Sprintf("Concurrent Book %d", i),
			Extension:   "cbz",
			PageCount:   30,
			AddedAt:     int64(1700000000 + i),
			AutoTags:    model.ParseTags(fmt.Sprintf("artist:writer_%d, tag_%d", i%5, i%8)),
		}
	}
	ids, err := st.UpsertScannedBatch(ctx, batch)
	if err != nil {
		t.Fatalf("seed batch: %v", err)
	}

	var wg sync.WaitGroup
	// Readers
	for r := 0; r < 8; r++ {
		wg.Add(1)
		go func(rid int) {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				switch (rid + i) % 5 {
				case 0:
					if _, err := st.Search(ctx, SearchParams{SortBy: "date_added", Order: "desc", Limit: 10}); err != nil {
						t.Errorf("Search: %v", err)
					}
				case 1:
					if _, err := st.Search(ctx, SearchParams{Filter: "writer_1", Limit: 10, SkipTotalCount: true}); err != nil {
						t.Errorf("Search filter: %v", err)
					}
				case 2:
					if _, err := st.SearchRandom(ctx, SearchParams{}, 5); err != nil {
						t.Errorf("SearchRandom: %v", err)
					}
				case 3:
					if _, err := st.TagStats(ctx, 1, true, ""); err != nil {
						t.Errorf("TagStats: %v", err)
					}
				case 4:
					if _, err := st.GetArchive(ctx, ids[(rid+i)%len(ids)]); err != nil {
						t.Errorf("GetArchive: %v", err)
					}
				}
			}
		}(r)
	}
	// Writers
	for w := 0; w < 4; w++ {
		wg.Add(1)
		go func(wid int) {
			defer wg.Done()
			for i := 0; i < 15; i++ {
				pubID := ids[(wid*7+i)%len(ids)]
				switch i % 3 {
				case 0:
					if err := st.UpdateProgress(ctx, pubID, int64(i+1)); err != nil {
						t.Errorf("UpdateProgress: %v", err)
					}
				case 1:
					tags := fmt.Sprintf("artist:writer_%d, extra_%d", wid, i%4)
					if err := st.UpdateArchiveMetadata(ctx, pubID, nil, &tags, nil); err != nil {
						t.Errorf("UpdateArchiveMetadata: %v", err)
					}
				case 2:
					if i == 14 && wid == 0 {
						st.ReleaseMemory(ctx)
					} else {
						if err := st.UpsertToc(ctx, pubID, (i%10)+1, "Ch"); err != nil {
							t.Errorf("UpsertToc: %v", err)
						}
					}
				}
			}
		}(w)
	}
	wg.Wait()
}

func BenchmarkStore5000(b *testing.B) {
	ctx := context.Background()
	dbPath := filepath.Join(b.TempDir(), "bench.db")
	st, err := Open(Options{
		DBPath:          dbPath,
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 100,
	})
	if err != nil {
		b.Fatalf("Open store: %v", err)
	}
	defer st.Close()

	const total = 5000
	allIDs := make([]string, 0, total)
	batch := make([]UpsertScanInput, 0, 500)
	for i := 1; i <= total; i++ {
		fp := []byte(fmt.Sprintf("%016d", i))
		batch = append(batch, UpsertScanInput{
			RelPath:     fmt.Sprintf("artist_%03d/book_%05d.cbz", i%100, i),
			Fingerprint: fp,
			FileSize:    int64(1024 * (10 + i%50)),
			FileMtimeNs: int64(1700000000 + i),
			Title:       fmt.Sprintf("サンプル漫画シリーズ 第%d巻 冒険譚", i),
			Extension:   "cbz",
			PageCount:   int64(20 + i%80),
			AddedAt:     int64(1700000000 + i),
			AutoTags: model.ParseTags(fmt.Sprintf(
				"artist:author_%03d, language:japanese, genre_%02d, ファンタジー, 日常",
				i%100, i%25,
			)),
		})
		if len(batch) == 500 {
			ids, err := st.UpsertScannedBatch(ctx, batch)
			if err != nil {
				b.Fatalf("batch insert: %v", err)
			}
			allIDs = append(allIDs, ids...)
			batch = batch[:0]
		}
	}
	st.Optimize(ctx)

	b.Run("FlatSortDateAddedDesc", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			res, err := st.Search(ctx, SearchParams{SortBy: "date_added", Order: "desc", Limit: 100})
			if err != nil || len(res.Data) != 100 {
				b.Fatalf("err=%v len=%d", err, len(res.Data))
			}
		}
	})

	b.Run("TagSearch", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			res, err := st.Search(ctx, SearchParams{Filter: "artist:author_042$ ファンタジー$", SortBy: "date_added", Order: "desc"})
			if err != nil || res.RecordsFiltered != 50 {
				b.Fatalf("err=%v filtered=%d", err, res.RecordsFiltered)
			}
		}
	})

	b.Run("SearchRandom10", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			res, err := st.SearchRandom(ctx, SearchParams{}, 10)
			if err != nil || len(res.Data) != 10 {
				b.Fatalf("err=%v len=%d", err, len(res.Data))
			}
		}
	})

	b.Run("TagStatsCold", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			st.tagStatsMu.Lock()
			st.tagStatsCached = nil
			st.tagStatsMu.Unlock()
			stats, err := st.TagStats(ctx, 1, true, "")
			if err != nil || len(stats) < 100 {
				b.Fatalf("err=%v len=%d", err, len(stats))
			}
		}
	})
}

func TestSearchAndRandomUpperBounds(t *testing.T) {
	ctx := context.Background()
	st, err := Open(Options{
		DBPath:          filepath.Join(t.TempDir(), "bounds.db"),
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: MaxSearchLimit + 500,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	if got := st.ArchivesPerPage(); got != MaxSearchLimit {
		t.Fatalf("ArchivesPerPage = %d, want %d", got, MaxSearchLimit)
	}

	const total = MaxSearchLimit + 5
	batch := make([]UpsertScanInput, 0, total)
	for i := 0; i < total; i++ {
		batch = append(batch, UpsertScanInput{
			RelPath:     fmt.Sprintf("item_%04d.cbz", i),
			Fingerprint: []byte(fmt.Sprintf("fp_bounds_%04d", i)),
			FileSize:    1000,
			FileMtimeNs: int64(i + 1),
			Title:       fmt.Sprintf("Book %04d", i),
			Extension:   "cbz",
			PageCount:   10,
			AddedAt:     int64(1700000000 + i),
		})
	}
	if _, err := st.UpsertScannedBatch(ctx, batch); err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Excessive positive Limit is clamped to MaxSearchLimit.
	flatRes, err := st.Search(ctx, SearchParams{Limit: 999999})
	if err != nil {
		t.Fatalf("Search flat excessive limit: %v", err)
	}
	if len(flatRes.Data) != MaxSearchLimit || flatRes.RecordsFiltered != total {
		t.Fatalf("flatRes len=%d filtered=%d, want len=%d filtered=%d", len(flatRes.Data), flatRes.RecordsFiltered, MaxSearchLimit, total)
	}

	// Internal negative Limit (< 0) continues to return all matching records.
	allRes, err := st.Search(ctx, SearchParams{Limit: -1})
	if err != nil {
		t.Fatalf("Search Limit=-1: %v", err)
	}
	if len(allRes.Data) != total {
		t.Fatalf("Limit=-1 len=%d, want %d", len(allRes.Data), total)
	}

	// Excessive SearchRandom count is clamped to MaxRandomCount.
	randFlat, err := st.SearchRandom(ctx, SearchParams{}, 999999)
	if err != nil {
		t.Fatalf("SearchRandom flat excessive count: %v", err)
	}
	if len(randFlat.Data) != MaxRandomCount || randFlat.RecordsTotal != total {
		t.Fatalf("randFlat len=%d total=%d, want len=%d total=%d", len(randFlat.Data), randFlat.RecordsTotal, MaxRandomCount, total)
	}
}

func TestJobsListFailStaleAndMissingPurge(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	if st.DBSizeBytes() <= 0 {
		t.Fatalf("expected positive DBSizeBytes for file-backed store")
	}

	// Jobs lifecycle: Create, Update, FailStaleActiveJobs, ListJobs
	j1, err := st.CreateJob(ctx, "library_scan")
	if err != nil {
		t.Fatalf("CreateJob 1: %v", err)
	}
	if err := st.UpdateJob(ctx, j1, "finished", map[string]any{"processed": 3}, ""); err != nil {
		t.Fatalf("UpdateJob 1: %v", err)
	}
	j2, err := st.CreateJob(ctx, "regen_thumbs")
	if err != nil {
		t.Fatalf("CreateJob 2: %v", err)
	}
	j3, err := st.CreateJob(ctx, "reapply_path_rules")
	if err != nil {
		t.Fatalf("CreateJob 3: %v", err)
	}
	if err := st.UpdateJob(ctx, j3, "cancelled", map[string]any{"processed": 1, "total": 5}, ""); err != nil {
		t.Fatalf("UpdateJob 3: %v", err)
	}

	staleCount, err := st.FailStaleActiveJobs(ctx, "interrupted by server restart")
	if err != nil {
		t.Fatalf("FailStaleActiveJobs: %v", err)
	}
	if staleCount != 1 {
		t.Fatalf("staleCount = %d, want 1", staleCount)
	}

	jobs, err := st.ListJobs(ctx, 10)
	if err != nil {
		t.Fatalf("ListJobs: %v", err)
	}
	if len(jobs) != 3 {
		t.Fatalf("ListJobs len = %d, want 3", len(jobs))
	}
	if jobs[0].ID != j3 || jobs[0].State != "cancelled" {
		t.Fatalf("jobs[0] = %+v, want id=%d cancelled", jobs[0], j3)
	}
	if jobs[1].ID != j2 || jobs[1].State != "failed" || jobs[1].Error != "interrupted by server restart" {
		t.Fatalf("jobs[1] = %+v, want id=%d failed with restart reason", jobs[1], j2)
	}
	if jobs[2].ID != j1 || jobs[2].State != "finished" || jobs[2].CreatedAt <= 0 {
		t.Fatalf("jobs[2] = %+v, want id=%d finished with timestamps", jobs[2], j1)
	}

	// Missing archives listing and missing-only purge safety
	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{RelPath: "active.cbz", Fingerprint: []byte("fp_active_0001"), FileSize: 100, FileMtimeNs: 1, Title: "Active Book", Extension: "cbz", PageCount: 10, AddedAt: 1000},
		{RelPath: "gone1.cbz", Fingerprint: []byte("fp_gone_000001"), FileSize: 200, FileMtimeNs: 2, Title: "Gone Book 1", Extension: "cbz", PageCount: 20, AddedAt: 1001},
		{RelPath: "gone2.cbz", Fingerprint: []byte("fp_gone_000002"), FileSize: 300, FileMtimeNs: 3, Title: "Gone Book 2", Extension: "cbz", PageCount: 30, AddedAt: 1002},
	})
	if err != nil {
		t.Fatalf("seed archives: %v", err)
	}
	snaps, _ := st.LoadScanSnapshots(ctx)
	var goneInternalIDs []int64
	for _, sn := range snaps {
		if sn.PublicID != ids[0] {
			goneInternalIDs = append(goneInternalIDs, sn.InternalID)
		}
	}
	if err := st.MarkMissing(ctx, goneInternalIDs, 2000); err != nil {
		t.Fatalf("MarkMissing: %v", err)
	}

	sum, err := st.GetLibrarySummary(ctx)
	if err != nil {
		t.Fatalf("GetLibrarySummary: %v", err)
	}
	if sum.ActiveArchives != 1 || sum.MissingArchives != 2 {
		t.Fatalf("summary = %+v, want active=1 missing=2", sum)
	}

	activeSet, allSet, err := st.ListPublicIDSets(ctx)
	if err != nil {
		t.Fatalf("ListPublicIDSets: %v", err)
	}
	if len(activeSet) != 1 || len(allSet) != 3 {
		t.Fatalf("sets active=%d all=%d, want 1 and 3", len(activeSet), len(allSet))
	}

	missing, err := st.ListMissingRecords(ctx)
	if err != nil {
		t.Fatalf("ListMissingRecords: %v", err)
	}
	if len(missing) != 2 {
		t.Fatalf("missing len = %d, want 2", len(missing))
	}

	// Attempting to purge an active ID alongside a missing ID must ONLY purge the missing ID.
	purged, err := st.PurgeMissingByIDs(ctx, []string{ids[0], ids[1]})
	if err != nil {
		t.Fatalf("PurgeMissingByIDs: %v", err)
	}
	if len(purged) != 1 || purged[0] != ids[1] {
		t.Fatalf("purged = %v, want [%s]", purged, ids[1])
	}
	if _, err := st.GetArchive(ctx, ids[0]); err != nil {
		t.Fatalf("active archive was unexpectedly removed: %v", err)
	}

	purgedRest, err := st.PurgeAllMissing(ctx)
	if err != nil {
		t.Fatalf("PurgeAllMissing: %v", err)
	}
	if len(purgedRest) != 1 || purgedRest[0] != ids[2] {
		t.Fatalf("purgedRest = %v, want [%s]", purgedRest, ids[2])
	}
	missingAfter, _ := st.ListMissingRecords(ctx)
	if len(missingAfter) != 0 {
		t.Fatalf("expected 0 missing after PurgeAllMissing, got %d", len(missingAfter))
	}
}
