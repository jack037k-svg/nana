package store

import (
	"context"
	"crypto/sha256"
	"errors"
	"strings"
	"testing"
	"time"

	"nana/internal/model"
)

func TestDateAddedPreservedOnRuleReapplyAndMove(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)
	now := time.Now().Unix()
	fp := sha256.Sum256([]byte("date-added-book"))

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath:     "orig/book.cbz",
		Fingerprint: fp[:],
		Title:       "Book One",
		Extension:   "cbz",
		PageCount:   12,
		AddedAt:     now,
		AutoTags:    []model.Tag{{Namespace: "artist", Text: "Creator"}},
	}})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}
	rec, err := st.GetArchiveRecord(ctx, ids[0])
	if err != nil {
		t.Fatalf("GetArchiveRecord: %v", err)
	}

	if _, err := st.ApplyAutoTagsBatch(ctx, []AutoRuleUpdate{{
		InternalID: rec.InternalID,
		Title:      "Book One",
		AutoTags:   []model.Tag{{Namespace: "artist", Text: "Creator"}, {Namespace: "genre", Text: "drama"}},
	}}); err != nil {
		t.Fatalf("ApplyAutoTagsBatch: %v", err)
	}
	arc, err := st.GetArchive(ctx, ids[0])
	if err != nil {
		t.Fatalf("GetArchive: %v", err)
	}
	hasDateAdded := false
	for _, tg := range arc.Tags {
		if tg.Namespace == "date_added" {
			hasDateAdded = true
			break
		}
	}
	if !hasDateAdded {
		t.Fatalf("date_added tag was deleted by ApplyAutoTagsBatch: %+v", arc.Tags)
	}
}

func TestMergeTagsAliasInvariantAndOverlapRejection(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)
	fp := sha256.Sum256([]byte("merge-inv-book"))

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath:     "merge/book.cbz",
		Fingerprint: fp[:],
		Title:       "Merge Book",
		Extension:   "cbz",
		PageCount:   10,
		AutoTags:    []model.Tag{{Namespace: "artist", Text: "Tag A"}},
	}})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Step 1: Tag A -> Tag B
	if _, err := st.MergeTags(ctx, []model.Tag{{Namespace: "artist", Text: "Tag A"}}, model.Tag{Namespace: "artist", Text: "Tag B"}); err != nil {
		t.Fatalf("MergeTags A->B: %v", err)
	}
	// Step 2: Merge via alias Tag A -> Tag C (must also alias Tag B -> Tag C)
	if _, err := st.MergeTags(ctx, []model.Tag{{Namespace: "artist", Text: "Tag A"}}, model.Tag{Namespace: "artist", Text: "Tag C"}); err != nil {
		t.Fatalf("MergeTags A->C: %v", err)
	}
	// Re-introducing Tag B must resolve to Tag C, not resurrect Tag B.
	res, err := st.ReconcileTaggerTags(ctx, ids[0], []model.Tag{{Namespace: "artist", Text: "Tag B"}})
	if err != nil {
		t.Fatalf("ReconcileTaggerTags(Tag B): %v", err)
	}
	if len(res.SkippedExisting) != 1 || res.SkippedExisting[0].Text != "Tag C" {
		t.Fatalf("expected Tag B to resolve to existing Tag C, got %+v", res)
	}

	// BatchUpdateArchiveTags must reject alias/canonical overlap.
	_, err = st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{{
		PublicID: ids[0],
		Add:      []model.Tag{{Namespace: "artist", Text: "Tag C"}},
		Remove:   []model.Tag{{Namespace: "artist", Text: "Tag B"}},
	}})
	if !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for alias/canonical overlap, got %v", err)
	}
}

func TestSearchPlansSchemaVersionAndArtistSort(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	var ver int
	if err := st.reader.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&ver); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if ver != currentSchemaVersion {
		t.Fatalf("user_version=%d, want %d", ver, currentSchemaVersion)
	}

	fp1 := sha256.Sum256([]byte("sort-1"))
	fp2 := sha256.Sum256([]byte("sort-2"))
	fp3 := sha256.Sum256([]byte("sort-3"))
	if _, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{RelPath: "s/1.cbz", Fingerprint: fp1[:], Title: "B1", Extension: "cbz", PageCount: 5, AddedAt: 100, AutoTags: []model.Tag{{Namespace: "artist", Text: "Zed"}}},
		{RelPath: "s/2.cbz", Fingerprint: fp2[:], Title: "B2", Extension: "cbz", PageCount: 5, AddedAt: 200, AutoTags: []model.Tag{{Namespace: "artist", Text: "Ada"}}},
		{RelPath: "s/3.cbz", Fingerprint: fp3[:], Title: "B3", Extension: "cbz", PageCount: 5, AddedAt: 300, AutoTags: []model.Tag{{Namespace: "", Text: "plain"}}},
	}); err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	res, err := st.Search(ctx, SearchParams{SortBy: "artist", Order: "asc"})
	if err != nil {
		t.Fatalf("Search artist asc: %v", err)
	}
	if len(res.Data) != 3 || res.Data[0].Title != "B3" || res.Data[1].Title != "B2" || res.Data[2].Title != "B1" {
		t.Fatalf("unexpected artist ASC order: %v, %v, %v", res.Data[0].Title, res.Data[1].Title, res.Data[2].Title)
	}

	// Verify EXPLAIN QUERY PLAN uses covering indexes with zero TEMP B-TREE for added ASC and artist ASC.
	for _, tc := range []struct {
		name  string
		query string
	}{
		{"added_at ASC", `EXPLAIN QUERY PLAN SELECT a.id FROM archives a WHERE a.missing_since = 0 ORDER BY ` + sortOrderSQL("date_added", "asc", false) + ` LIMIT 100`},
		{"artist ASC", `EXPLAIN QUERY PLAN SELECT a.id FROM archives a WHERE a.missing_since = 0 ORDER BY ` + sortOrderSQL("artist", "asc", false) + ` LIMIT 100`},
	} {
		rows, err := st.reader.QueryContext(ctx, tc.query)
		if err != nil {
			t.Fatalf("%s EQP: %v", tc.name, err)
		}
		var details []string
		for rows.Next() {
			var id, parent, notused int
			var detail string
			if err := rows.Scan(&id, &parent, &notused, &detail); err != nil {
				rows.Close()
				t.Fatalf("scan EQP: %v", err)
			}
			details = append(details, detail)
		}
		rows.Close()
		joined := strings.Join(details, " | ")
		if strings.Contains(joined, "TEMP B-TREE") {
			t.Fatalf("%s unexpectedly used TEMP B-TREE: %s", tc.name, joined)
		}
	}

	// Unnamespaced tag must not match leading colon search.
	colonRes, err := st.Search(ctx, SearchParams{Filter: ":pla"})
	if err != nil {
		t.Fatalf("Search :pla: %v", err)
	}
	if colonRes.RecordsFiltered != 0 {
		t.Fatalf("expected :pla not to match unnamespaced 'plain', got %d", colonRes.RecordsFiltered)
	}
}
