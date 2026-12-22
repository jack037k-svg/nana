package store

import (
	"context"
	"crypto/sha256"
	"fmt"
	"testing"
	"time"

	"nana/internal/model"
)

func TestSetTagsVisibilityExplicitCriteriaAndProtection(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)
	now := time.Now().Unix()

	// Seed 210 archives to exercise the chunked (>200) FTS rebuild path as well.
	const total = 210
	batch := make([]UpsertScanInput, 0, total)
	for i := 0; i < total; i++ {
		fp := sha256.Sum256([]byte(fmt.Sprintf("vis-book-%03d", i)))
		tags := []model.Tag{
			{Namespace: "artist", Text: "Creator A"},
			{Namespace: "common", Text: "frequent"},
		}
		if i == 0 {
			tags = append(tags, model.Tag{Namespace: "rare", Text: "singleton"})
		}
		batch = append(batch, UpsertScanInput{
			RelPath:     fmt.Sprintf("vis/book_%03d.cbz", i),
			Fingerprint: fp[:],
			Title:       fmt.Sprintf("Visibility Book %03d", i),
			Extension:   "cbz",
			PageCount:   10,
			AddedAt:     now - int64(total-i),
			AutoTags:    tags,
		})
	}
	if _, err := st.UpsertScannedBatch(ctx, batch); err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Hide common tag across all 210 archives (>200 chunked FTS rebuild).
	n, err := st.SetTagsVisibility(ctx, true, []model.Tag{{Namespace: "common", Text: "frequent"}}, nil)
	if err != nil || n != 1 {
		t.Fatalf("SetTagsVisibility(hide common): n=%d err=%v", n, err)
	}
	sr, err := st.Search(ctx, SearchParams{Filter: "frequent"})
	if err != nil || sr.RecordsFiltered != 0 {
		t.Fatalf("expected hidden tag excluded from default FTS, got %d err=%v", sr.RecordsFiltered, err)
	}
	srHid, err := st.Search(ctx, SearchParams{Filter: "frequent", IncludeHiddenTags: true})
	if err != nil || srHid.RecordsFiltered != total {
		t.Fatalf("expected hidden tag found with IncludeHiddenTags=true, got %d err=%v", srHid.RecordsFiltered, err)
	}

	// Criteria hide rare tags with weight < 2 (must ignore date_added even though weight == 1).
	nCrit, err := st.SetTagsVisibility(ctx, true, nil, &TagVisibilityCriteria{HasWeightLt: true, WeightLt: 2})
	if err != nil || nCrit != 1 {
		t.Fatalf("SetTagsVisibility(criteria weight<2): n=%d want 1 err=%v", nCrit, err)
	}

	// Unhide common tag.
	if n, err := st.SetTagsVisibility(ctx, false, []model.Tag{{Namespace: "common", Text: "frequent"}}, nil); err != nil || n != 1 {
		t.Fatalf("SetTagsVisibility(unhide common): n=%d err=%v", n, err)
	}
	srAfter, err := st.Search(ctx, SearchParams{Filter: "frequent"})
	if err != nil || srAfter.RecordsFiltered != total {
		t.Fatalf("expected unhidden tag back in FTS, got %d err=%v", srAfter.RecordsFiltered, err)
	}
}
