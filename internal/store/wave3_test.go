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
	res, err := st.TagPreviews(ctx, queries, 10, false)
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
	resHidden, err := st.TagPreviews(ctx, []string{`meta:secret`}, 10, true)
	if err != nil {
		t.Fatalf("TagPreviews(includeHidden=true): %v", err)
	}
	if p := resHidden[`meta:secret`]; p.Total != 1 || len(p.Archives) != 1 || p.Archives[0].Title != "Beta Book" {
		t.Fatalf("hidden tag preview unexpected: %+v", p)
	}

	// Context cancellation error must propagate instead of being swallowed.
	canceledCtx, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := st.TagPreviews(canceledCtx, []string{`meta:secret`}, 10, true); !errors.Is(err, context.Canceled) {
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
