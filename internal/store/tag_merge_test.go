package store

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"nana/internal/model"
)

func insertMergeArchive(t *testing.T, st *Store, n int, autoTags string) string {
	t.Helper()
	ids, err := st.UpsertScannedBatch(context.Background(), []UpsertScanInput{{
		RelPath:     fmt.Sprintf("merge/book%d.cbz", n),
		Fingerprint: []byte(fmt.Sprintf("merge-fp-%d", n)),
		FileSize:    1024,
		FileMtimeNs: int64(100 + n),
		Title:       fmt.Sprintf("Merge Book %d", n),
		Extension:   "cbz",
		PageCount:   10,
		AddedAt:     1700000000 + int64(n),
		AutoTags:    model.ParseTags(autoTags),
	}})
	if err != nil {
		t.Fatalf("insert archive: %v", err)
	}
	return ids[0]
}

// allTagSourceMap merges visible and hidden tags: a canonical tag created by
// the tagger starts globally hidden, so collision outcomes may land there.
func allTagSourceMap(t *testing.T, st *Store, pubID string) map[string]string {
	t.Helper()
	out := tagSourceMap(t, st, pubID)
	for k, v := range tagHiddenSourceMap(t, st, pubID) {
		out[k] = v
	}
	return out
}

func tagWeights(t *testing.T, st *Store) map[string]int {
	t.Helper()
	stats, err := st.TagStats(context.Background(), 1, true, "")
	if err != nil {
		t.Fatalf("TagStats: %v", err)
	}
	out := map[string]int{}
	for _, s := range stats {
		out[model.FormatTag(s.Namespace, s.Text)] = s.Weight
	}
	return out
}

func TestMergeTagsRewriteAndPersistence(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	arc1 := insertMergeArchive(t, st, 1, "artist:Alpha")
	arc2 := insertMergeArchive(t, st, 2, "artist:Alpha")

	// arc1: alias attached manually; arc2: alias attached by tagger.
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: arc1, Add: model.ParseTags("character:OldHero")},
	}); err != nil {
		t.Fatalf("manual add alias: %v", err)
	}
	if _, err := st.ReconcileTaggerTags(ctx, arc2, model.ParseTags("character:OldHero")); err != nil {
		t.Fatalf("tagger add alias: %v", err)
	}
	if _, err := st.ReconcileTaggerTags(ctx, arc1, model.ParseTags("character:Hero")); err != nil {
		t.Fatalf("tagger add canonical on arc1: %v", err)
	}

	res, err := st.MergeTags(ctx, model.ParseTags("character:OldHero"), model.ParseTags("character:Hero")[0])
	if err != nil {
		t.Fatalf("MergeTags: %v", err)
	}
	if res.MergedTags != 1 {
		t.Fatalf("MergedTags = %d, want 1", res.MergedTags)
	}
	if res.UpdatedArchives != 2 {
		t.Fatalf("UpdatedArchives = %d, want 2", res.UpdatedArchives)
	}

	// arc1 collision: manual alias beats tagger canonical. The canonical tag
	// was created by the tagger, so it starts hidden and lands in HiddenTags.
	if got := allTagSourceMap(t, st, arc1)["character:Hero"]; got != "manual" {
		t.Fatalf("arc1 character:Hero source = %q, want manual (map=%v)", got, allTagSourceMap(t, st, arc1))
	}
	if got := allTagSourceMap(t, st, arc2)["character:Hero"]; got != "tagger" {
		t.Fatalf("arc2 character:Hero source = %q, want tagger", got)
	}
	if _, ok := tagSourceMap(t, st, arc1)["character:OldHero"]; ok {
		t.Fatalf("arc1 still carries alias tag")
	}

	weights := tagWeights(t, st)
	if weights["character:Hero"] != 2 {
		t.Fatalf("character:Hero weight = %d, want 2 (%v)", weights["character:Hero"], weights)
	}
	if _, ok := weights["character:OldHero"]; ok {
		t.Fatalf("alias tag still in stats: %v", weights)
	}

	// Persistence: a fresh archive where the tagger sends the alias gets the
	// canonical tag; a manual add of the alias also lands on the canonical.
	arc3 := insertMergeArchive(t, st, 3, "artist:Alpha")
	if _, err := st.ReconcileTaggerTags(ctx, arc3, model.ParseTags("character:OldHero")); err != nil {
		t.Fatalf("tagger reconcile alias after merge: %v", err)
	}
	if got := allTagSourceMap(t, st, arc3)["character:Hero"]; got != "tagger" {
		t.Fatalf("arc3 character:Hero source = %q, want tagger", got)
	}
	arc4 := insertMergeArchive(t, st, 4, "artist:Alpha")
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: arc4, Add: model.ParseTags("character:OldHero")},
	}); err != nil {
		t.Fatalf("manual add alias after merge: %v", err)
	}
	if got := allTagSourceMap(t, st, arc4)["character:Hero"]; got != "manual" {
		t.Fatalf("arc4 character:Hero source = %q, want manual", got)
	}

	// Batch removal by alias name removes the canonical row.
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: arc4, Remove: model.ParseTags("character:OldHero")},
	}); err != nil {
		t.Fatalf("batch remove alias: %v", err)
	}
	if _, ok := allTagSourceMap(t, st, arc4)["character:Hero"]; ok {
		t.Fatalf("arc4 still carries canonical after alias removal")
	}
}

func TestMergeTagsSourceRankCollisions(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	// arcA: canonical suppressed, alias manual -> manual wins over suppressed.
	arcA := insertMergeArchive(t, st, 11, "artist:Alpha")
	if _, err := st.ReconcileTaggerTags(ctx, arcA, model.ParseTags("character:Hero")); err != nil {
		t.Fatalf("seed tagger canonical: %v", err)
	}
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: arcA, Remove: model.ParseTags("character:Hero")},
	}); err != nil {
		t.Fatalf("suppress canonical: %v", err)
	}
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: arcA, Add: model.ParseTags("character:OldHero")},
	}); err != nil {
		t.Fatalf("manual alias: %v", err)
	}

	// arcB: canonical suppressed, alias tagger -> suppressed wins.
	arcB := insertMergeArchive(t, st, 12, "artist:Alpha")
	if _, err := st.ReconcileTaggerTags(ctx, arcB, model.ParseTags("character:Hero")); err != nil {
		t.Fatalf("seed tagger canonical B: %v", err)
	}
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{
		{PublicID: arcB, Remove: model.ParseTags("character:Hero")},
	}); err != nil {
		t.Fatalf("suppress canonical B: %v", err)
	}
	if _, err := st.ReconcileTaggerTags(ctx, arcB, model.ParseTags("character:OldHero")); err != nil {
		t.Fatalf("tagger alias B: %v", err)
	}

	// arcC: canonical auto, alias tagger -> tagger wins.
	arcC := insertMergeArchive(t, st, 13, "artist:Alpha, character:Hero")
	if _, err := st.ReconcileTaggerTags(ctx, arcC, model.ParseTags("character:OldHero")); err != nil {
		t.Fatalf("tagger alias C: %v", err)
	}

	if _, err := st.MergeTags(ctx, model.ParseTags("character:OldHero"), model.ParseTags("character:Hero")[0]); err != nil {
		t.Fatalf("MergeTags: %v", err)
	}

	if got := allTagSourceMap(t, st, arcA)["character:Hero"]; got != "manual" {
		t.Fatalf("arcA source = %q, want manual (suppressed must yield to manual)", got)
	}
	if _, ok := allTagSourceMap(t, st, arcB)["character:Hero"]; ok {
		t.Fatalf("arcB resurrected suppressed canonical: %v", allTagSourceMap(t, st, arcB))
	}
	if got := allTagSourceMap(t, st, arcC)["character:Hero"]; got != "tagger" {
		t.Fatalf("arcC source = %q, want tagger (tagger beats auto)", got)
	}
}

func TestMergeTagsRenameAndChainRepoint(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	arc1 := insertMergeArchive(t, st, 21, "genre:SciFi")
	arc2 := insertMergeArchive(t, st, 22, "artist:Beta")

	// Rename to a not-yet-existing target (also creates it visible).
	if _, err := st.MergeTags(ctx, model.ParseTags("genre:SciFi"), model.ParseTags("genre:Science Fiction")[0]); err != nil {
		t.Fatalf("rename merge: %v", err)
	}
	if got := tagSourceMap(t, st, arc1)["genre:Science Fiction"]; got != "auto" {
		t.Fatalf("arc1 renamed tag source = %q, want auto", got)
	}
	weights := tagWeights(t, st)
	if weights["genre:Science Fiction"] != 1 {
		t.Fatalf("renamed weight = %d, want 1", weights["genre:Science Fiction"])
	}

	// Chain: SciFi -> Science Fiction, then Science Fiction -> SF.
	// The original alias must be repointed so it resolves straight to SF.
	if _, err := st.MergeTags(ctx, model.ParseTags("genre:Science Fiction"), model.ParseTags("genre:SF")[0]); err != nil {
		t.Fatalf("chain merge: %v", err)
	}
	if _, err := st.ReconcileTaggerTags(ctx, arc2, model.ParseTags("genre:SciFi")); err != nil {
		t.Fatalf("tagger sends oldest alias: %v", err)
	}
	got := allTagSourceMap(t, st, arc2)
	if got["genre:SF"] != "tagger" {
		t.Fatalf("arc2 after chain = %v, want genre:SF tagger", got)
	}
	if _, ok := got["genre:Science Fiction"]; ok {
		t.Fatalf("arc2 carries intermediate name: %v", got)
	}
}

func TestMergeTagsValidation(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)
	_ = insertMergeArchive(t, st, 31, "fantasy")

	cases := []struct {
		name    string
		sources []model.Tag
		target  model.Tag
	}{
		{"empty sources", nil, model.ParseTags("fantasy")[0]},
		{"reserved target", model.ParseTags("fantasy"), model.ParseTags("date_added:123")[0]},
		{"reserved source", model.ParseTags("date_added:123"), model.ParseTags("fantasy")[0]},
		{"self merge", model.ParseTags("fantasy"), model.ParseTags("Fantasy")[0]},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := st.MergeTags(ctx, tc.sources, tc.target); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("err = %v, want ErrInvalidInput", err)
			}
		})
	}
}

func TestMergeTagsSearchByAlias(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	arcAlias := insertMergeArchive(t, st, 41, "artist:Alpha")
	arcCanon := insertMergeArchive(t, st, 42, "artist:Alpha, character:Newhero")
	arcOther := insertMergeArchive(t, st, 43, "artist:Beta")

	if _, err := st.ReconcileTaggerTags(ctx, arcAlias, model.ParseTags("character:Oldheroxyz")); err != nil {
		t.Fatalf("tagger alias: %v", err)
	}
	if _, err := st.MergeTags(ctx, model.ParseTags("character:Oldheroxyz"), model.ParseTags("character:Newhero")[0]); err != nil {
		t.Fatalf("MergeTags: %v", err)
	}

	searchIDs := func(filter string) map[string]bool {
		t.Helper()
		res, err := st.Search(ctx, SearchParams{Filter: filter})
		if err != nil {
			t.Fatalf("search %q: %v", filter, err)
		}
		out := map[string]bool{}
		for _, a := range res.Data {
			out[a.ID] = true
		}
		return out
	}

	// Namespaced exact search by the old alias spelling resolves canonical.
	ids := searchIDs("character:Oldheroxyz$")
	if !ids[arcAlias] || !ids[arcCanon] || ids[arcOther] {
		t.Fatalf("namespaced exact alias search = %v, want alias+canonical archives only", ids)
	}

	// Free-text search by alias spelling (FTS): the canonical-only archive
	// must also hit because its FTS is rebuilt during the merge.
	ids = searchIDs("oldheroxyz")
	if !ids[arcAlias] || !ids[arcCanon] || ids[arcOther] {
		t.Fatalf("free-text alias search = %v, want alias+canonical archives only", ids)
	}

	// Bare exact alias token.
	ids = searchIDs("oldheroxyz$")
	if !ids[arcAlias] || !ids[arcCanon] || ids[arcOther] {
		t.Fatalf("bare exact alias search = %v, want alias+canonical archives only", ids)
	}
}
