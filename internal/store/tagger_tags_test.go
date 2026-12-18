package store

import (
	"context"
	"errors"
	"testing"

	"nana/internal/model"
)

func tagSourceMap(t *testing.T, st *Store, pubID string) map[string]string {
	t.Helper()
	arc, err := st.GetArchive(context.Background(), pubID)
	if err != nil {
		t.Fatalf("GetArchive: %v", err)
	}
	out := map[string]string{}
	for _, tg := range arc.Tags {
		out[tg.Raw] = tg.Source
	}
	return out
}

func tagHiddenSourceMap(t *testing.T, st *Store, pubID string) map[string]string {
	t.Helper()
	arc, err := st.GetArchive(context.Background(), pubID)
	if err != nil {
		t.Fatalf("GetArchive: %v", err)
	}
	out := map[string]string{}
	for _, tg := range arc.HiddenTags {
		out[tg.Raw] = tg.Source
	}
	return out
}

func rawList(tags []model.Tag) []string {
	out := make([]string, 0, len(tags))
	for _, tg := range tags {
		out = append(out, model.FormatTag(tg.Namespace, tg.Text))
	}
	return out
}

func TestTaggerReconcileProtection(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	ids, err := st.UpsertScannedBatch(ctx, []UpsertScanInput{{
		RelPath:     "tagger/book1.cbz",
		Fingerprint: []byte("tagger-fp1"),
		FileSize:    1024,
		FileMtimeNs: 100,
		Title:       "Tagger Book",
		Extension:   "cbz",
		PageCount:   10,
		AddedAt:     1700000000,
		AutoTags:    model.ParseTags("artist:Alpha, fantasy"),
	}})
	if err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}
	pubID := ids[0]

	// User removes auto "fantasy" (-> suppressed) and adds manual "mystery".
	userTags := "artist:Alpha, mystery, date_added:1700000000"
	if err := st.UpdateArchiveMetadata(ctx, pubID, nil, &userTags, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata: %v", err)
	}

	// Tagger wants a mix: two new tags, one auto, one manual, one suppressed.
	res, err := st.ReconcileTaggerTags(ctx, pubID, model.ParseTags("character:Hero, fantasy, mystery, artist:Alpha, attribute:glasses"))
	if err != nil {
		t.Fatalf("ReconcileTaggerTags: %v", err)
	}
	assertRaws := func(what string, got []model.Tag, want ...string) {
		t.Helper()
		gotRaws := rawList(got)
		if len(gotRaws) != len(want) {
			t.Fatalf("%s = %v, want %v", what, gotRaws, want)
		}
		for i, w := range want {
			if gotRaws[i] != w {
				t.Fatalf("%s = %v, want %v", what, gotRaws, want)
			}
		}
	}
	assertRaws("inserted", res.Inserted, "attribute:glasses", "character:Hero")
	assertRaws("skippedExisting", res.SkippedExisting, "mystery", "artist:Alpha")
	assertRaws("suppressed", res.Suppressed, "fantasy")
	assertRaws("deleted", res.Deleted)

	srcs := tagSourceMap(t, st, pubID)
	hiddenSrcs := tagHiddenSourceMap(t, st, pubID)
	if hiddenSrcs["character:Hero"] != "tagger" || hiddenSrcs["attribute:glasses"] != "tagger" {
		t.Fatalf("tagger sources wrong (hidden): %v", hiddenSrcs)
	}
	if _, ok := srcs["character:Hero"]; ok {
		t.Fatalf("new tagger tag became visible: %v", srcs)
	}
	if srcs["artist:Alpha"] != "auto" || srcs["mystery"] != "manual" {
		t.Fatalf("preserved sources wrong: %v", srcs)
	}
	if _, ok := srcs["fantasy"]; ok {
		t.Fatalf("suppressed fantasy became visible: %v", srcs)
	}

	// Second run: stale tagger tag is deleted, kept tagger tag is untouched and unlisted.
	res, err = st.ReconcileTaggerTags(ctx, pubID, model.ParseTags("character:Hero"))
	if err != nil {
		t.Fatalf("ReconcileTaggerTags second: %v", err)
	}
	assertRaws("deleted second", res.Deleted, "attribute:glasses")
	assertRaws("inserted second", res.Inserted)
	srcs = tagSourceMap(t, st, pubID)
	hiddenSrcs = tagHiddenSourceMap(t, st, pubID)
	if hiddenSrcs["character:Hero"] != "tagger" {
		t.Fatalf("character:Hero should remain tagger: %v", hiddenSrcs)
	}
	if _, ok := srcs["attribute:glasses"]; ok {
		t.Fatalf("stale tagger tag remained visible: %v", srcs)
	}
	if _, ok := hiddenSrcs["attribute:glasses"]; ok {
		t.Fatalf("stale tagger tag remained hidden: %v", hiddenSrcs)
	}

	// User explicitly removes the tagger tag via batch remove -> suppressed, and
	// the tagger cannot resurrect it on the next reconcile. (Omission from a
	// replacement list no longer suppresses hidden tags; it preserves them.)
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{{
		PublicID: pubID,
		Remove:   model.ParseTags("character:Hero"),
	}}); err != nil {
		t.Fatalf("BatchUpdateArchiveTags remove tagger tag: %v", err)
	}
	res, err = st.ReconcileTaggerTags(ctx, pubID, model.ParseTags("character:Hero, tag:newone"))
	if err != nil {
		t.Fatalf("ReconcileTaggerTags third: %v", err)
	}
	assertRaws("suppressed third", res.Suppressed, "character:Hero")
	assertRaws("inserted third", res.Inserted, "tag:newone")
	srcs = tagSourceMap(t, st, pubID)
	if _, ok := srcs["character:Hero"]; ok {
		t.Fatalf("user-removed tagger tag resurrected visible: %v", srcs)
	}
	if _, ok := tagHiddenSourceMap(t, st, pubID)["character:Hero"]; ok {
		t.Fatalf("user-removed tagger tag resurrected hidden: %v", srcs)
	}

	// Batch remove of a tagger tag also suppresses it.
	if _, err := st.BatchUpdateArchiveTags(ctx, []ArchiveTagDelta{{
		PublicID: pubID,
		Remove:   model.ParseTags("tag:newone"),
	}}); err != nil {
		t.Fatalf("BatchUpdateArchiveTags remove: %v", err)
	}
	res, err = st.ReconcileTaggerTags(ctx, pubID, model.ParseTags("tag:newone"))
	if err != nil {
		t.Fatalf("ReconcileTaggerTags fourth: %v", err)
	}
	assertRaws("suppressed fourth", res.Suppressed, "tag:newone")

	// User explicitly re-adds a suppressed tag -> manual, and the tagger must not delete it.
	userTags3 := "artist:Alpha, mystery, tag:newone"
	if err := st.UpdateArchiveMetadata(ctx, pubID, nil, &userTags3, nil); err != nil {
		t.Fatalf("UpdateArchiveMetadata re-add: %v", err)
	}
	if got := tagHiddenSourceMap(t, st, pubID)["tag:newone"]; got != "manual" {
		t.Fatalf("re-added suppressed tag source = %q, want manual (still globally hidden)", got)
	}
	res, err = st.ReconcileTaggerTags(ctx, pubID, nil)
	if err != nil {
		t.Fatalf("ReconcileTaggerTags empty: %v", err)
	}
	assertRaws("deleted empty", res.Deleted)
	if got := tagHiddenSourceMap(t, st, pubID)["tag:newone"]; got != "manual" {
		t.Fatalf("manual tag touched by empty reconcile: %q", got)
	}

	// Errors: unknown archive and reserved namespace.
	if _, err := st.ReconcileTaggerTags(ctx, "0000000000000000", model.ParseTags("tag:x")); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown archive err = %v, want ErrNotFound", err)
	}
	if _, err := st.ReconcileTaggerTags(ctx, pubID, model.ParseTags("date_added:123")); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("date_added err = %v, want ErrInvalidInput", err)
	}
}
