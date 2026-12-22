package store

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"nana/internal/model"
)

func TestTagPreviewsEdgeCasesAndAliases(t *testing.T) {
	ctx := context.Background()
	st, err := Open(Options{
		DBPath:      filepath.Join(t.TempDir(), "previews.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	_, err = st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{
			RelPath:     "alpha.cbz",
			Fingerprint: []byte("fp_prev_1"),
			FileSize:    100,
			FileMtimeNs: 1,
			Title:       "Alpha Book",
			Extension:   "cbz",
			PageCount:   10,
			AddedAt:     1000,
			AutoTags: []model.Tag{
				{Namespace: "artist", Text: "Space Author"},
				{Namespace: "tag", Text: "-dash-lead"},
				{Namespace: "series", Text: "Old Name"},
			},
		},
		{
			RelPath:     "beta.cbz",
			Fingerprint: []byte("fp_prev_2"),
			FileSize:    100,
			FileMtimeNs: 2,
			Title:       "Beta Book",
			Extension:   "cbz",
			PageCount:   12,
			AddedAt:     2000,
			AutoTags: []model.Tag{
				{Namespace: "artist", Text: "Space Author"},
				{Namespace: "series", Text: "New Name"},
				{Namespace: "meta", Text: "secret"},
			},
		},
	})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Merge "series:Old Name" -> "series:New Name" to verify alias resolution.
	if _, err := st.MergeTags(ctx, []model.Tag{{Namespace: "series", Text: "Old Name"}}, model.Tag{Namespace: "series", Text: "New Name"}); err != nil {
		t.Fatalf("MergeTags: %v", err)
	}
	// Hide "meta:secret".
	if _, err := st.SetTagsVisibility(ctx, true, []model.Tag{{Namespace: "meta", Text: "secret"}}, nil); err != nil {
		t.Fatalf("SetTagsVisibility: %v", err)
	}

	queries := []string{
		`"artist:Space Author"$`,
		`tag:-dash-lead$`,
		`series:Old Name`,
		`meta:secret`,
		`missing:tag`,
	}

	// Hidden excluded by default.
	res, err := st.TagPreviews(ctx, queries, 10, false, "")
	if err != nil {
		t.Fatalf("TagPreviews(includeHidden=false): %v", err)
	}
	if p := res[`"artist:Space Author"$`]; p.Total != 2 || len(p.Archives) != 2 || p.Archives[0].Title != "Beta Book" {
		t.Fatalf("space author preview unexpected: %+v", p)
	}
	if p := res[`tag:-dash-lead$`]; p.Total != 1 || len(p.Archives) != 1 || p.Archives[0].Title != "Alpha Book" {
		t.Fatalf("leading dash preview unexpected: %+v", p)
	}
	if p := res[`series:Old Name`]; p.Total != 2 || len(p.Archives) != 2 {
		t.Fatalf("alias preview unexpected: %+v", p)
	}
	if p := res[`meta:secret`]; p.Total != 0 || len(p.Archives) != 0 {
		t.Fatalf("hidden tag should be empty when includeHidden=false: %+v", p)
	}
	if p := res[`missing:tag`]; p.Total != 0 || len(p.Archives) != 0 {
		t.Fatalf("missing tag unexpected: %+v", p)
	}

	// Hidden included when requested.
	resHidden, err := st.TagPreviews(ctx, []string{`meta:secret`}, 10, true, "")
	if err != nil {
		t.Fatalf("TagPreviews(includeHidden=true): %v", err)
	}
	if p := resHidden[`meta:secret`]; p.Total != 1 || len(p.Archives) != 1 || p.Archives[0].Title != "Beta Book" {
		t.Fatalf("hidden tag preview unexpected: %+v", p)
	}

	// Context cancellation error must propagate instead of being swallowed.
	canceledCtx, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := st.TagPreviews(canceledCtx, []string{`meta:secret`}, 10, true, ""); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
}

func TestListJobsPageBeyond200(t *testing.T) {
	ctx := context.Background()
	st, err := Open(Options{
		DBPath:      filepath.Join(t.TempDir(), "jobs_page.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	// Create 205 active jobs (finished pruning does not delete active jobs).
	const totalJobs = 205
	for i := 0; i < totalJobs; i++ {
		if _, err := st.CreateJob(ctx, fmt.Sprintf("task_%d", i)); err != nil {
			t.Fatalf("CreateJob %d: %v", i, err)
		}
	}

	page, total, err := st.ListJobsPage(ctx, 200, 10)
	if err != nil {
		t.Fatalf("ListJobsPage: %v", err)
	}
	if total != totalJobs {
		t.Fatalf("total = %d, want %d", total, totalJobs)
	}
	if len(page) != 5 {
		t.Fatalf("len(page) = %d, want 5 (jobs past index 200 must be reachable)", len(page))
	}
	if page[0].ID <= page[4].ID {
		t.Fatalf("expected descending order, got %d..%d", page[0].ID, page[4].ID)
	}

	// Offset far past total returns empty slice without overflow.
	emptyPage, total2, err := st.ListJobsPage(ctx, 1<<30, 20)
	if err != nil {
		t.Fatalf("ListJobsPage overflow offset: %v", err)
	}
	if len(emptyPage) != 0 || total2 != totalJobs {
		t.Fatalf("overflow offset got len=%d total=%d", len(emptyPage), total2)
	}
}

func TestTagStatsAndPreviewsCategoryFilter(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	_, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{
			RelPath: "cat/a1.cbz", Fingerprint: []byte("fp_cat_1"), Title: "Alpha One",
			Extension: "cbz", PageCount: 10, AddedAt: 1000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatAlpha"},
				{Namespace: "artist", Text: "ArtistOne"},
				{Namespace: "genre", Text: "SharedTag"},
				{Namespace: "meta", Text: "HiddenMeta"},
			},
		},
		{
			RelPath: "cat/a2.cbz", Fingerprint: []byte("fp_cat_2"), Title: "Alpha Two",
			Extension: "cbz", PageCount: 10, AddedAt: 2000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatLegacy"},
				{Namespace: "artist", Text: "ArtistOne"},
				{Namespace: "genre", Text: "AlphaOnly"},
			},
		},
		{
			RelPath: "cat/b1.cbz", Fingerprint: []byte("fp_cat_3"), Title: "Beta One",
			Extension: "cbz", PageCount: 10, AddedAt: 3000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatBeta"},
				{Namespace: "artist", Text: "ArtistOne"},
				{Namespace: "artist", Text: "ArtistTwo"},
				{Namespace: "genre", Text: "SharedTag"},
			},
		},
		{
			RelPath: "cat/a_missing.cbz", Fingerprint: []byte("fp_cat_4"), Title: "Alpha Missing",
			Extension: "cbz", PageCount: 10, AddedAt: 4000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatAlpha"},
				{Namespace: "artist", Text: "ArtistMissing"},
			},
		},
		{
			RelPath: "cat/hidden.cbz", Fingerprint: []byte("fp_cat_5"), Title: "Hidden Cat Book",
			Extension: "cbz", PageCount: 10, AddedAt: 5000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatHidden"},
				{Namespace: "artist", Text: "ArtistHidden"},
			},
		},
	})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Mark missing archive.
	snaps, err := st.LoadScanSnapshots(ctx)
	if err != nil {
		t.Fatalf("LoadScanSnapshots: %v", err)
	}
	for _, sn := range snaps {
		if sn.RelPath == "cat/a_missing.cbz" {
			if err := st.MarkMissing(ctx, []int64{sn.InternalID}, 6000); err != nil {
				t.Fatalf("MarkMissing: %v", err)
			}
		}
		if sn.RelPath == "cat/a1.cbz" {
			// Suppress genre:SharedTag on a1 so it must not count in CatAlpha.
			empty := "category:CatAlpha, artist:ArtistOne, meta:HiddenMeta"
			if err := st.UpdateArchiveMetadata(ctx, sn.PublicID, nil, &empty, nil); err != nil {
				t.Fatalf("UpdateArchiveMetadata: %v", err)
			}
		}
	}

	// Merge category:CatLegacy -> category:CatAlpha to verify alias resolution.
	if _, err := st.MergeTags(ctx, []model.Tag{{Namespace: "category", Text: "CatLegacy"}}, model.Tag{Namespace: "category", Text: "CatAlpha"}); err != nil {
		t.Fatalf("MergeTags: %v", err)
	}
	// Hide meta:HiddenMeta and category:CatHidden.
	if _, err := st.SetTagsVisibility(ctx, true, []model.Tag{
		{Namespace: "meta", Text: "HiddenMeta"},
		{Namespace: "category", Text: "CatHidden"},
	}, nil); err != nil {
		t.Fatalf("SetTagsVisibility: %v", err)
	}

	// TagStats for CatAlpha (case-insensitive) without hidden tags.
	stats, err := st.TagStats(ctx, 1, false, "catalpha")
	if err != nil {
		t.Fatalf("TagStats(catalpha): %v", err)
	}
	weightMap := make(map[string]int, len(stats))
	for _, s := range stats {
		weightMap[model.FormatTag(s.Namespace, s.Text)] = s.Weight
	}
	if weightMap["artist:ArtistOne"] != 2 {
		t.Fatalf("artist:ArtistOne weight=%d, want 2 (map=%v)", weightMap["artist:ArtistOne"], weightMap)
	}
	if weightMap["genre:AlphaOnly"] != 1 {
		t.Fatalf("genre:AlphaOnly weight=%d, want 1", weightMap["genre:AlphaOnly"])
	}
	if _, ok := weightMap["artist:ArtistTwo"]; ok {
		t.Fatalf("unexpected ArtistTwo in CatAlpha stats: %v", weightMap)
	}
	if _, ok := weightMap["artist:ArtistMissing"]; ok {
		t.Fatalf("unexpected missing archive tag in CatAlpha stats: %v", weightMap)
	}
	if _, ok := weightMap["genre:SharedTag"]; ok {
		t.Fatalf("unexpected suppressed tag in CatAlpha stats: %v", weightMap)
	}
	if _, ok := weightMap["meta:HiddenMeta"]; ok {
		t.Fatalf("unexpected hidden tag in CatAlpha stats: %v", weightMap)
	}

	// Alias category name resolves to CatAlpha.
	aliasStats, err := st.TagStats(ctx, 2, false, "CatLegacy")
	if err != nil {
		t.Fatalf("TagStats(CatLegacy): %v", err)
	}
	if len(aliasStats) == 0 {
		t.Fatalf("expected non-empty alias stats with minWeight=2")
	}
	for _, s := range aliasStats {
		if s.Weight < 2 {
			t.Fatalf("expected weight >= 2, got %+v", s)
		}
	}

	// Hidden tag returned when includeHidden=true.
	withHidden, err := st.TagStats(ctx, 1, true, "CatAlpha")
	if err != nil {
		t.Fatalf("TagStats(CatAlpha, includeHidden=true): %v", err)
	}
	foundHiddenMeta := false
	for _, s := range withHidden {
		if s.Namespace == "meta" && s.Text == "HiddenMeta" && s.Hidden {
			foundHiddenMeta = true
		}
	}
	if !foundHiddenMeta {
		t.Fatalf("expected meta:HiddenMeta when includeHidden=true, got %+v", withHidden)
	}

	// Hidden category excluded when includeHidden=false, included when true.
	hidCatFalse, err := st.TagStats(ctx, 1, false, "CatHidden")
	if err != nil || len(hidCatFalse) != 0 {
		t.Fatalf("TagStats(CatHidden, false): len=%d err=%v", len(hidCatFalse), err)
	}
	hidCatTrue, err := st.TagStats(ctx, 1, true, "CatHidden")
	if err != nil || len(hidCatTrue) == 0 {
		t.Fatalf("TagStats(CatHidden, true): len=%d err=%v", len(hidCatTrue), err)
	}

	// Unknown category returns empty slice.
	unknownStats, err := st.TagStats(ctx, 1, false, "DoesNotExist")
	if err != nil || len(unknownStats) != 0 {
		t.Fatalf("TagStats(DoesNotExist): len=%d err=%v", len(unknownStats), err)
	}

	// TagPreviews scoped to CatAlpha.
	prevRes, err := st.TagPreviews(ctx, []string{"artist:ArtistOne$", "artist:ArtistTwo$"}, 10, false, "catalpha")
	if err != nil {
		t.Fatalf("TagPreviews(catalpha): %v", err)
	}
	p1 := prevRes["artist:ArtistOne$"]
	if p1.Total != 2 || len(p1.Archives) != 2 || p1.Archives[0].Title != "Alpha Two" || p1.Archives[1].Title != "Alpha One" {
		t.Fatalf("ArtistOne preview in CatAlpha unexpected: %+v", p1)
	}
	p2 := prevRes["artist:ArtistTwo$"]
	if p2.Total != 0 || len(p2.Archives) != 0 {
		t.Fatalf("ArtistTwo preview in CatAlpha should be empty: %+v", p2)
	}

	// TagPreviews with alias resolves to CatAlpha.
	prevAlias, err := st.TagPreviews(ctx, []string{"artist:ArtistOne$"}, 10, false, "CatLegacy")
	if err != nil || prevAlias["artist:ArtistOne$"].Total != 2 {
		t.Fatalf("TagPreviews(CatLegacy) unexpected: res=%+v err=%v", prevAlias, err)
	}

	// TagPreviews with unknown or hidden category (includeHidden=false) returns empty entries for every requested tag.
	prevUnknown, err := st.TagPreviews(ctx, []string{"artist:ArtistOne$"}, 10, false, "UnknownCat")
	if err != nil {
		t.Fatalf("TagPreviews(UnknownCat): %v", err)
	}
	if entry, ok := prevUnknown["artist:ArtistOne$"]; !ok || entry.Total != 0 || len(entry.Archives) != 0 {
		t.Fatalf("expected empty entry for UnknownCat: ok=%v entry=%+v", ok, entry)
	}
	prevHidFalse, err := st.TagPreviews(ctx, []string{"artist:ArtistHidden$"}, 10, false, "CatHidden")
	if err != nil {
		t.Fatalf("TagPreviews(CatHidden, false): %v", err)
	}
	if entry, ok := prevHidFalse["artist:ArtistHidden$"]; !ok || entry.Total != 0 || len(entry.Archives) != 0 {
		t.Fatalf("expected empty entry for hidden category when includeHidden=false: ok=%v entry=%+v", ok, entry)
	}
	prevHidTrue, err := st.TagPreviews(ctx, []string{"artist:ArtistHidden$"}, 10, true, "CatHidden")
	if err != nil {
		t.Fatalf("TagPreviews(CatHidden, true): %v", err)
	}
	if entry := prevHidTrue["artist:ArtistHidden$"]; entry.Total != 1 || len(entry.Archives) != 1 {
		t.Fatalf("expected 1 entry for hidden category when includeHidden=true: %+v", entry)
	}
}

func TestTagStatsCategoryCacheAndQueryPlans(t *testing.T) {
	ctx := context.Background()
	st, err := Open(Options{
		DBPath:      filepath.Join(t.TempDir(), "cat_cache_qp.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer st.Close()

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{
			RelPath: "a/1.cbz", Fingerprint: []byte("fp_cache_1"), FileSize: 100, FileMtimeNs: 1,
			Title: "Cache Book One", Extension: "cbz", PageCount: 10, AddedAt: 1000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatAlpha"},
				{Namespace: "artist", Text: "WriterA"},
				{Namespace: "genre", Text: "GenreOne"},
			},
		},
		{
			RelPath: "a/2.cbz", Fingerprint: []byte("fp_cache_2"), FileSize: 100, FileMtimeNs: 2,
			Title: "Cache Book Two", Extension: "cbz", PageCount: 10, AddedAt: 2000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatAlpha"},
				{Namespace: "artist", Text: "WriterB"},
				{Namespace: "genre", Text: "GenreOne"},
			},
		},
		{
			RelPath: "h/1.cbz", Fingerprint: []byte("fp_cache_3"), FileSize: 100, FileMtimeNs: 3,
			Title: "Hidden Cat Book", Extension: "cbz", PageCount: 10, AddedAt: 3000,
			AutoTags: []model.Tag{
				{Namespace: "category", Text: "CatHidden"},
				{Namespace: "artist", Text: "WriterH"},
			},
		},
	})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Hide CatHidden.
	if _, err := st.SetTagsVisibility(ctx, true, []model.Tag{{Namespace: "category", Text: "CatHidden"}}, nil); err != nil {
		t.Fatalf("SetTagsVisibility: %v", err)
	}

	// 1. Query plans BEFORE ANALYZE (do not call st.Optimize).
	ph24 := strings.TrimSuffix(strings.Repeat("?,", 24), ",")
	prevArgs := make([]any, 25)
	for i := range prevArgs {
		prevArgs[i] = int64(i + 1)
	}
	prevCountEQP := `EXPLAIN QUERY PLAN
		SELECT at.tag_id, COUNT(*)
		FROM archive_tags at
		WHERE at.tag_id IN (` + ph24 + `)
		  AND at.source != 'suppressed'
		  AND EXISTS (SELECT 1 FROM archive_tags cat_at WHERE cat_at.archive_id = at.archive_id AND cat_at.tag_id = ? AND cat_at.source != 'suppressed')
		GROUP BY at.tag_id`
	rows, err := st.reader.QueryContext(ctx, prevCountEQP, prevArgs...)
	if err != nil {
		t.Fatalf("EXPLAIN TagPreviews count: %v", err)
	}
	sawActiveTagIdx := false
	for rows.Next() {
		var id, parent, notused int
		var detail string
		_ = rows.Scan(&id, &parent, &notused, &detail)
		if strings.Contains(detail, "idx_archive_tags_active_tag") {
			sawActiveTagIdx = true
		}
		if strings.Contains(detail, "USE TEMP B-TREE FOR GROUP BY") {
			rows.Close()
			t.Fatalf("unexpected TEMP B-TREE FOR GROUP BY in TagPreviews count plan (pre-ANALYZE): %s", detail)
		}
		if strings.Contains(detail, "AUTOMATIC") {
			rows.Close()
			t.Fatalf("unexpected AUTOMATIC index in TagPreviews count plan (pre-ANALYZE): %s", detail)
		}
	}
	rows.Close()
	if !sawActiveTagIdx {
		t.Fatalf("expected TagPreviews count plan to use idx_archive_tags_active_tag")
	}

	statsEQP := `EXPLAIN QUERY PLAN
		SELECT t.namespace, t.name, agg.weight, t.is_hidden
		FROM (
			SELECT at.tag_id, COUNT(*) AS weight
			FROM archive_tags cat_at
			JOIN archive_tags at ON at.archive_id = cat_at.archive_id AND at.source != 'suppressed'
			WHERE cat_at.tag_id = ? AND cat_at.source != 'suppressed'
			GROUP BY at.tag_id
		) agg
		JOIN tags t ON t.id = agg.tag_id
		ORDER BY agg.weight DESC, t.namespace ASC, t.name ASC`
	rows, err = st.reader.QueryContext(ctx, statsEQP, int64(1))
	if err != nil {
		t.Fatalf("EXPLAIN TagStats category: %v", err)
	}
	sawTagIdx := false
	sawArcIdx := false
	for rows.Next() {
		var id, parent, notused int
		var detail string
		_ = rows.Scan(&id, &parent, &notused, &detail)
		if strings.Contains(detail, "idx_archive_tags_active_tag") {
			sawTagIdx = true
		}
		if strings.Contains(detail, "idx_archive_tags_active_arc") {
			sawArcIdx = true
		}
		if strings.Contains(detail, "AUTOMATIC") {
			rows.Close()
			t.Fatalf("unexpected AUTOMATIC index in TagStats category plan (pre-ANALYZE): %s", detail)
		}
	}
	rows.Close()
	if !sawTagIdx || !sawArcIdx {
		t.Fatalf("expected TagStats category plan to use both idx_archive_tags_active_tag (%v) and idx_archive_tags_active_arc (%v)", sawTagIdx, sawArcIdx)
	}

	// 2. Cache population, non-tag write isolation, and unknown category non-pollution.
	stats, err := st.TagStats(ctx, 1, false, "CatAlpha")
	if err != nil || len(stats) == 0 {
		t.Fatalf("TagStats(CatAlpha): len=%d err=%v", len(stats), err)
	}
	st.tagStatsMu.RLock()
	_, alphaCached := st.tagStatsCatCache["catalpha"]
	genBefore := st.tagStatsGen.Load()
	st.tagStatsMu.RUnlock()
	if !alphaCached {
		t.Fatalf("expected tagStatsCatCache[catalpha] to be populated")
	}

	if err := st.UpdateProgress(ctx, ids[0], 3); err != nil {
		t.Fatalf("UpdateProgress: %v", err)
	}
	if st.tagStatsGen.Load() != genBefore {
		t.Fatalf("UpdateProgress must not bump tagStatsGen")
	}

	unknown, err := st.TagStats(ctx, 1, false, "DoesNotExist")
	if err != nil || len(unknown) != 0 {
		t.Fatalf("TagStats(DoesNotExist): len=%d err=%v", len(unknown), err)
	}
	st.tagStatsMu.RLock()
	_, unknownCached := st.tagStatsCatCache["doesnotexist"]
	st.tagStatsMu.RUnlock()
	if unknownCached {
		t.Fatalf("unknown category must not pollute tagStatsCatCache")
	}

	// 3. Hidden category cache hit respects includeHidden in both directions.
	hidFalse1, err := st.TagStats(ctx, 1, false, "CatHidden")
	if err != nil || len(hidFalse1) != 0 {
		t.Fatalf("CatHidden includeHidden=false (cold): len=%d err=%v", len(hidFalse1), err)
	}
	hidTrue1, err := st.TagStats(ctx, 1, true, "CatHidden")
	if err != nil || len(hidTrue1) == 0 {
		t.Fatalf("CatHidden includeHidden=true (warm): len=%d err=%v", len(hidTrue1), err)
	}
	hidFalse2, err := st.TagStats(ctx, 1, false, "CatHidden")
	if err != nil || len(hidFalse2) != 0 {
		t.Fatalf("CatHidden includeHidden=false (warm): len=%d err=%v", len(hidFalse2), err)
	}

	// 4. ReleaseMemory clears category cache and subsequent calls repopulate cleanly.
	st.ReleaseMemory(ctx)
	st.tagStatsMu.RLock()
	catCacheNil := st.tagStatsCatCache == nil
	st.tagStatsMu.RUnlock()
	if !catCacheNil {
		t.Fatalf("expected ReleaseMemory to clear tagStatsCatCache")
	}
	if _, err := st.TagStats(ctx, 1, false, "CatAlpha"); err != nil {
		t.Fatalf("TagStats(CatAlpha) after ReleaseMemory: %v", err)
	}

	// 5. Invalidation on UpdateArchiveMetadata, SetTagsVisibility, MergeTags, MarkMissing.
	newTags := "category:CatAlpha, artist:WriterA, genre:GenreOne, genre:BrandNewTag"
	if err := st.UpdateArchiveMetadata(ctx, ids[0], nil, &newTags, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata: %v", err)
	}
	hasTag := func(list []model.TagStat, ns, text string) bool {
		for _, s := range list {
			if s.Namespace == ns && s.Text == text {
				return true
			}
		}
		return false
	}
	afterMeta, err := st.TagStats(ctx, 1, false, "CatAlpha")
	if err != nil || !hasTag(afterMeta, "genre", "BrandNewTag") {
		t.Fatalf("expected BrandNewTag after UpdateArchiveMetadata invalidation, got %+v err=%v", afterMeta, err)
	}

	if _, err := st.SetTagsVisibility(ctx, true, []model.Tag{{Namespace: "genre", Text: "BrandNewTag"}}, nil); err != nil {
		t.Fatalf("SetTagsVisibility: %v", err)
	}
	afterVis, err := st.TagStats(ctx, 1, false, "CatAlpha")
	if err != nil || hasTag(afterVis, "genre", "BrandNewTag") {
		t.Fatalf("expected BrandNewTag hidden after SetTagsVisibility invalidation, got %+v err=%v", afterVis, err)
	}

	if _, err := st.MergeTags(ctx, []model.Tag{{Namespace: "genre", Text: "GenreOne"}}, model.Tag{Namespace: "genre", Text: "GenreMerged"}); err != nil {
		t.Fatalf("MergeTags: %v", err)
	}
	afterMerge, err := st.TagStats(ctx, 1, false, "CatAlpha")
	if err != nil || !hasTag(afterMerge, "genre", "GenreMerged") || hasTag(afterMerge, "genre", "GenreOne") {
		t.Fatalf("expected GenreMerged replacing GenreOne after MergeTags, got %+v err=%v", afterMerge, err)
	}

	snaps, _ := st.LoadScanSnapshots(ctx)
	var bookTwoID int64
	for _, sn := range snaps {
		if sn.PublicID == ids[1] {
			bookTwoID = sn.InternalID
		}
	}
	if err := st.MarkMissing(ctx, []int64{bookTwoID}, 5000); err != nil {
		t.Fatalf("MarkMissing: %v", err)
	}
	afterMissing, err := st.TagStats(ctx, 1, false, "CatAlpha")
	if err != nil || hasTag(afterMissing, "artist", "WriterB") {
		t.Fatalf("expected WriterB excluded after MarkMissing, got %+v err=%v", afterMissing, err)
	}

	// 6. Pre-canceled context on cold category TagStats returns context.Canceled.
	st.tagStatsGen.Add(1)
	canceledCtx, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := st.TagStats(canceledCtx, 1, false, "CatAlpha"); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled for cold category TagStats, got %v", err)
	}
}
