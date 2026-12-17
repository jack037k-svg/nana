package store

import (
	"context"
	"errors"
	"testing"

	"nana/internal/model"
)

func TestBatchUpdateArchiveTagsSemantics(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{
		{
			RelPath: "a/book1.cbz", Fingerprint: []byte("batch-fp-000001"), FileSize: 100, FileMtimeNs: 1,
			Title: "Book One", Extension: "cbz", PageCount: 10, AddedAt: 1700000000,
			AutoTags: model.ParseTags("artist:Alpha, fantasy"),
		},
		{
			RelPath: "a/book2.cbz", Fingerprint: []byte("batch-fp-000002"), FileSize: 100, FileMtimeNs: 2,
			Title: "Book Two", Extension: "cbz", PageCount: 10, AddedAt: 1700000000,
			AutoTags: model.ParseTags("artist:Alpha"),
		},
	})
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
	id1, id2 := ids[0], ids[1]

	// Make "fantasy" suppressed and add a manual tag on book1.
	manual := "artist:Alpha, mystery"
	if err := st.UpdateArchiveMetadata(ctx, id1, nil, &manual, nil); err != nil {
		t.Fatalf("seed manual tags: %v", err)
	}

	tagList := func(arc model.Archive) map[string]bool {
		m := map[string]bool{}
		for _, tg := range arc.Tags {
			m[tg.Raw] = true
		}
		return m
	}

	// Book1: remove manual mystery, re-add suppressed fantasy (-> manual), add new manual tag.
	// Book2: add the same new tag.
	n, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{
			PublicID: id1,
			Add:      model.ParseTags("fantasy, tag:newone"),
			Remove:   model.ParseTags("mystery"),
		},
		{
			PublicID: id2,
			Add:      model.ParseTags("tag:newone"),
		},
	})
	if err != nil || n != 2 {
		t.Fatalf("BatchUpdateArchiveTags n=%d err=%v, want 2", n, err)
	}

	arc1, err := st.GetArchive(ctx, id1)
	if err != nil {
		t.Fatalf("GetArchive book1: %v", err)
	}
	tags1 := tagList(arc1)
	if tags1["mystery"] || !tags1["fantasy"] || !tags1["tag:newone"] || !tags1["artist:Alpha"] {
		t.Fatalf("book1 tags wrong: %v (all+suppressed=%v)", arc1.Tags, arc1.TagsRaw)
	}
	arc2, err := st.GetArchive(ctx, id2)
	if err != nil {
		t.Fatalf("GetArchive book2: %v", err)
	}
	if !tagList(arc2)["tag:newone"] {
		t.Fatalf("book2 tags wrong: %v", arc2.Tags)
	}

	// Removing an auto tag suppresses it.
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{{
		PublicID: id2,
		Remove:   model.ParseTags("artist:Alpha"),
	}}); err != nil {
		t.Fatalf("remove auto: %v", err)
	}
	arc2, _ = st.GetArchive(ctx, id2)
	if tagList(arc2)["artist:Alpha"] {
		t.Fatalf("auto tag should be suppressed after remove: %v", arc2.Tags)
	}

	// Atomicity: unknown ID rolls back the whole batch.
	before, _ := st.GetArchive(ctx, id1)
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: id1, Add: model.ParseTags("tag:shouldnotstick")},
		{PublicID: "0000000000000000", Add: model.ParseTags("tag:x")},
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
	after, _ := st.GetArchive(ctx, id1)
	if tagList(after)["tag:shouldnotstick"] || after.TagsRaw != before.TagsRaw {
		t.Fatalf("batch was not atomic: before=%q after=%q", before.TagsRaw, after.TagsRaw)
	}

	// Validation: reserved namespace, add/remove overlap, duplicate ids.
	bad := [][]ArchiveTagDelta{
		{{PublicID: id1, Add: model.ParseTags("date_added:123")}},
		{{PublicID: id1, Add: model.ParseTags("tag:x"), Remove: model.ParseTags("tag:x")}},
		{
			{PublicID: id1, Add: model.ParseTags("tag:x")},
			{PublicID: id1, Add: model.ParseTags("tag:y")},
		},
		{{PublicID: id1}},
	}
	for i, upd := range bad {
		if _, err := st.BatchUpdateArchiveTags(ctx, upd); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("bad case %d: err=%v, want ErrInvalidInput", i, err)
		}
	}
}

func TestPatchArchiveStructuredTags(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath: "a/book.cbz", Fingerprint: []byte("batch-fp-0000ss"), FileSize: 100, FileMtimeNs: 1,
		Title: "Book", Extension: "cbz", PageCount: 10, AddedAt: 1700000000,
		AutoTags: model.ParseTags("fantasy"),
	}})
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
	pubID := ids[0]

	// Structured replacement including date_added updates added_at like the raw-string path.
	tags := []model.Tag{
		{Namespace: "artist", Text: "Beta"},
		{Namespace: "date_added", Text: "1700009999"},
		{Namespace: "", Text: "tag with spaces"},
	}
	if err := st.PatchArchive(ctx, pubID, ArchivePatch{Tags: tags, HasTags: true}); err != nil {
		t.Fatalf("PatchArchive tags: %v", err)
	}
	rec, err := st.GetArchiveRecord(ctx, pubID)
	if err != nil {
		t.Fatalf("GetArchiveRecord: %v", err)
	}
	if rec.AddedAt != 1700009999 {
		t.Fatalf("added_at=%d, want 1700009999", rec.AddedAt)
	}
	arc, err := st.GetArchive(ctx, pubID)
	if err != nil {
		t.Fatalf("GetArchive: %v", err)
	}
	raws := map[string]bool{}
	for _, tg := range arc.Tags {
		raws[tg.Raw] = true
	}
	if !raws["artist:Beta"] || !raws["tag with spaces"] || raws["fantasy"] {
		t.Fatalf("structured tags wrong: %v", arc.Tags)
	}
}

func TestPatchArchiveAtomicOrdering(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath: "a/book.cbz", Fingerprint: []byte("patch-fp-000001"), FileSize: 100, FileMtimeNs: 1,
		Title: "Book", Extension: "cbz", PageCount: 10, AddedAt: 1700000000,
		AutoTags: model.ParseTags("fantasy"),
	}})
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
	pubID := ids[0]

	// Missing archive: the whole patch is rejected.
	progress := int64(3)
	isNew := true
	fav := true
	if err := st.PatchArchive(ctx, "0000000000000000", ArchivePatch{Progress: &progress, IsNew: &isNew, IsFavorite: &fav}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("patch missing: err=%v, want ErrNotFound", err)
	}

	// Establish a favorite timestamp and new flag first.
	if err := st.PatchArchive(ctx, pubID, ArchivePatch{IsNew: &isNew, IsFavorite: &fav}); err != nil {
		t.Fatalf("seed patch: %v", err)
	}
	before, err := st.GetArchive(ctx, pubID)
	if err != nil {
		t.Fatalf("get before: %v", err)
	}
	if !before.IsFavorite || before.FavoritedAt == 0 {
		t.Fatalf("seed favorite missing: %+v", before)
	}

	// Combined patch: empty title ignored, progress applied,
	// explicit isNew wins over progress clearing it, favorite timestamp preserved.
	emptyTitle := "  "
	if err := st.PatchArchive(ctx, pubID, ArchivePatch{
		Title: &emptyTitle, Progress: &progress, IsNew: &isNew, IsFavorite: &fav,
	}); err != nil {
		t.Fatalf("combined patch: %v", err)
	}
	after, err := st.GetArchive(ctx, pubID)
	if err != nil {
		t.Fatalf("get after: %v", err)
	}
	if after.Title != "Book" {
		t.Fatalf("empty title must be ignored, got %q", after.Title)
	}
	if after.Progress != 3 {
		t.Fatalf("progress=%d, want 3", after.Progress)
	}
	if !after.IsNew {
		t.Fatalf("explicit isNew must win over progress")
	}
	if after.FavoritedAt != before.FavoritedAt {
		t.Fatalf("favoritedAt changed: %d -> %d", before.FavoritedAt, after.FavoritedAt)
	}

	// Empty patch is a no-op success.
	if err := st.PatchArchive(ctx, pubID, ArchivePatch{}); err != nil {
		t.Fatalf("empty patch: %v", err)
	}
}
