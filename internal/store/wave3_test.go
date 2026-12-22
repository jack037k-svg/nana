package store

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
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
