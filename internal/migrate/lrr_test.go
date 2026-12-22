package migrate

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"nana/internal/archive"
	"nana/internal/metadata"
	"nana/internal/model"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
)

func toDoubleEncodedUTF8(s string) string {
	var b strings.Builder
	for _, bt := range []byte(s) {
		b.WriteRune(rune(bt))
	}
	return b.String()
}

func writeSampleCBZ(t *testing.T, p string, c color.RGBA) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", p, err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	img.SetRGBA(0, 0, c)
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg encode: %v", err)
	}
	f, err := os.Create(p)
	if err != nil {
		t.Fatalf("create %s: %v", p, err)
	}
	zw := zip.NewWriter(f)
	for _, name := range []string{"01.jpg", "02.jpg", "03.jpg"} {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("zip create %s: %v", name, err)
		}
		if _, err := w.Write(jpg.Bytes()); err != nil {
			t.Fatalf("zip write %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("file close: %v", err)
	}
}

func TestFixDoubleEncodedUTF8(t *testing.T) {
	// LANraragi Perl mojibake for "満腹亭"
	mojibake := "\u00e6\u00ba\u0080\u00e8\u0085\u00b9\u00e4\u00ba\u00ad"
	if got := FixDoubleEncodedUTF8(mojibake); got != "満腹亭" {
		t.Fatalf("expected 満腹亭, got %q", got)
	}
	// Normal UTF-8 must remain untouched.
	if got := FixDoubleEncodedUTF8("星降る街の図書館"); got != "星降る街の図書館" {
		t.Fatalf("normal UTF-8 altered: %q", got)
	}
	// Pure ASCII must remain untouched.
	if got := FixDoubleEncodedUTF8("Cyber Neon Vol.1"); got != "Cyber Neon Vol.1" {
		t.Fatalf("ASCII altered: %q", got)
	}
}

func TestImportLRRBackupSelfContained(t *testing.T) {
	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")

	cbzVol1 := filepath.Join(contentDir, "Starlit Library Vol.1.cbz")
	cbzVol2 := filepath.Join(contentDir, "Starlit Library Vol.2.cbz")
	cbzSide := filepath.Join(contentDir, "Side Story.cbz")
	writeSampleCBZ(t, cbzVol1, color.RGBA{220, 60, 60, 255})
	writeSampleCBZ(t, cbzVol2, color.RGBA{60, 220, 60, 255})
	writeSampleCBZ(t, cbzSide, color.RGBA{60, 60, 220, 255})

	idVol1, err := archive.ComputeLegacyLRRArcID(cbzVol1)
	if err != nil {
		t.Fatalf("ComputeLegacyLRRArcID vol1: %v", err)
	}
	idVol2, err := archive.ComputeLegacyLRRArcID(cbzVol2)
	if err != nil {
		t.Fatalf("ComputeLegacyLRRArcID vol2: %v", err)
	}

	isNewFalse := false
	backup := LRRBackup{
		Archives: []LRRBackupArchive{
			{
				ArcID:    idVol1,
				Title:    toDoubleEncodedUTF8("星降る街の図書館 第1巻"),
				Filename: "Starlit Library Vol.1",
				Summary:  toDoubleEncodedUTF8("第1巻のあらすじ"),
				Tags:     toDoubleEncodedUTF8("artist:テスト作家, fantasy, language:japanese"),
				Progress: 2,
				IsNew:    &isNewFalse,
				Toc: []model.TocEntry{
					{Page: 1, Name: toDoubleEncodedUTF8("プロローグ")},
				},
			},
			{
				ArcID:    idVol2,
				Title:    toDoubleEncodedUTF8("星降る街の図書館 第2巻"),
				Filename: "Starlit Library Vol.2",
				Summary:  "Second volume",
				Tags:     toDoubleEncodedUTF8("artist:テスト作家, fantasy, language:japanese"),
			},
			{
				// Stem fallback matching when legacy SHA-1 does not match.
				ArcID:    "0000000000000000000000000000000000000000",
				Title:    "Side Story Collection",
				Filename: "Side Story",
				Tags:     "slice of life",
			},
			{
				// Unmatched entry should be counted cleanly without error.
				ArcID:    "ffffffffffffffffffffffffffffffffffffffff",
				Title:    "Missing Book",
				Filename: "Does Not Exist",
			},
		},
		Categories: []LRRBackupCategory{
			{
				CatID:    "SET_1000000001",
				Name:     "Favorites",
				Pinned:   "1",
				Archives: []string{idVol1},
			},
			{
				CatID:  "SET_1000000002",
				Name:   toDoubleEncodedUTF8("ファンタジー特集"),
				Search: "fantasy$",
			},
		},
		Tankoubons: []LRRBackupTankoubon{
			{
				TankID:   "TANK_1000000001",
				Name:     toDoubleEncodedUTF8("星降る街の図書館"),
				Summary:  "Complete series",
				Tags:     "fantasy",
				Archives: []string{idVol1, idVol2},
			},
		},
	}

	backupPath := filepath.Join(tmp, "backup.json")
	rawBackup, err := json.Marshal(backup)
	if err != nil {
		t.Fatalf("marshal backup: %v", err)
	}
	if err := os.WriteFile(backupPath, rawBackup, 0o644); err != nil {
		t.Fatalf("write backup: %v", err)
	}

	st, err := store.Open(store.Options{
		DBPath:          filepath.Join(tmp, "nana.db"),
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 100,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()

	pool := archive.NewPool(16, time.Minute)
	defer pool.Close()

	tm, err := thumb.NewManager(filepath.Join(tmp, "thumbs"), 2, 64, pool)
	if err != nil {
		t.Fatalf("thumb.NewManager: %v", err)
	}
	defer tm.Close()

	ext, err := metadata.NewExtractor(metadata.DefaultRulesConfig())
	if err != nil {
		t.Fatalf("metadata.NewExtractor: %v", err)
	}
	sc := scanner.New(scanner.Options{
		ContentDir: contentDir,
		Store:      st,
		Pool:       pool,
		Thumbs:     tm,
		Extractor:  ext,
		Workers:    2,
	})
	defer sc.Close()

	ctx := context.Background()
	report, err := ImportLRRBackup(ctx, backupPath, st, sc)
	if err != nil {
		t.Fatalf("ImportLRRBackup: %v", err)
	}

	if report.ScannedFiles != 3 || report.ArchivesMatched != 3 || report.ArchivesUnmatched != 1 {
		t.Fatalf("unexpected archive counts: %+v", report)
	}
	if report.FavoritesImported != 1 {
		t.Fatalf("unexpected favorites count: %+v", report)
	}

	// Verify UTF-8 repaired search, natural sort, progress, and TOC.
	res, err := st.Search(ctx, store.SearchParams{Filter: "星降る街", SortBy: "title", Order: "asc"})
	if err != nil || len(res.Data) != 2 {
		t.Fatalf("expected 2 volumes for 星降る街, got err=%v len=%d", err, len(res.Data))
	}
	if res.Data[0].Title != "星降る街の図書館 第1巻" || res.Data[1].Title != "星降る街の図書館 第2巻" {
		t.Fatalf("UTF-8 repair or natural sort mismatch: %q, %q", res.Data[0].Title, res.Data[1].Title)
	}
	vol1, err := st.GetArchive(ctx, res.Data[0].ID)
	if err != nil {
		t.Fatalf("GetArchive vol1: %v", err)
	}
	if vol1.Progress != 2 || vol1.IsNew || len(vol1.Toc) != 1 || vol1.Toc[0].Name != "プロローグ" {
		t.Fatalf("unexpected imported archive metadata: progress=%d isNew=%v toc=%+v", vol1.Progress, vol1.IsNew, vol1.Toc)
	}
	if !vol1.IsFavorite || vol1.FavoritedAt == 0 {
		t.Fatalf("expected vol1 to be favorited from static Favorites category, got isFavorite=%v favoritedAt=%d", vol1.IsFavorite, vol1.FavoritedAt)
	}

	vol2, err := st.GetArchive(ctx, res.Data[1].ID)
	if err != nil {
		t.Fatalf("GetArchive vol2: %v", err)
	}
	if vol2.IsFavorite {
		t.Fatalf("expected vol2 not to be favorited")
	}

	// Verify favorite-only search returns vol1.
	favRes, err := st.Search(ctx, store.SearchParams{FavoriteOnly: true})
	if err != nil || favRes.RecordsFiltered != 1 || favRes.Data[0].ID != vol1.ID {
		t.Fatalf("favorite search failed: err=%v filtered=%d", err, favRes.RecordsFiltered)
	}
}

func TestImportLRRFlexIsNewDuplicateArcIDAndEmptyTags(t *testing.T) {
	var a1, a2 LRRBackupArchive
	if err := json.Unmarshal([]byte(`{"arcid":"x","isnew":"true"}`), &a1); err != nil || a1.IsNew == nil || !*a1.IsNew {
		t.Fatalf("expected string true to decode, got %+v err=%v", a1.IsNew, err)
	}
	if err := json.Unmarshal([]byte(`{"arcid":"x","isnew":0}`), &a2); err != nil || a2.IsNew == nil || *a2.IsNew {
		t.Fatalf("expected numeric 0 to decode false, got %+v err=%v", a2.IsNew, err)
	}

	tmp := t.TempDir()
	contentDir := filepath.Join(tmp, "content")
	cbzPath := filepath.Join(contentDir, "CreatorX", "Book One.cbz")
	writeSampleCBZ(t, cbzPath, color.RGBA{10, 80, 120, 255})

	legacyID, err := archive.ComputeLegacyLRRArcID(cbzPath)
	if err != nil {
		t.Fatalf("ComputeLegacyLRRArcID: %v", err)
	}

	backupPath := filepath.Join(tmp, "backup.json")
	backupJSON, _ := json.Marshal(map[string]any{
		"archives": []map[string]any{
			{"arcid": legacyID, "title": "First Title", "filename": "Book One", "tags": ""},
			{"arcid": legacyID, "title": "Should Not Overwrite", "filename": "Book One", "tags": ""},
		},
	})
	if err := os.WriteFile(backupPath, backupJSON, 0o644); err != nil {
		t.Fatalf("write backup: %v", err)
	}

	st, err := store.Open(store.Options{DBPath: filepath.Join(tmp, "nana.db"), MaxMemoryMB: 32, ReaderConns: 2})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer st.Close()
	pool := archive.NewPool(4, time.Minute)
	defer pool.Close()
	ext, err := metadata.NewExtractor(metadata.RulesConfig{
		PathSegments: []metadata.PathSegmentRule{{Index: 0, Namespace: "artist"}},
	})
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}
	sc := scanner.New(scanner.Options{ContentDir: contentDir, Store: st, Pool: pool, Extractor: ext, Workers: 2})
	defer sc.Close()

	report, err := ImportLRRBackup(context.Background(), backupPath, st, sc)
	if err != nil {
		t.Fatalf("ImportLRRBackup: %v", err)
	}
	if report.ArchivesMatched != 1 || report.ArchivesUnmatched != 1 {
		t.Fatalf("expected 1 matched and 1 unmatched for duplicate ArcID, got %+v", report)
	}
	sr, err := st.Search(context.Background(), store.SearchParams{})
	if err != nil || len(sr.Data) != 1 {
		t.Fatalf("Search: err=%v len=%d", err, len(sr.Data))
	}
	if sr.Data[0].Title != "First Title" {
		t.Fatalf("duplicate ArcID overwrote title: got %q want %q", sr.Data[0].Title, "First Title")
	}
	hasArtist := false
	for _, tg := range sr.Data[0].Tags {
		if tg.Namespace == "artist" && tg.Text == "CreatorX" {
			hasArtist = true
		}
	}
	if !hasArtist {
		t.Fatalf("empty backup tags suppressed auto artist tag: %+v", sr.Data[0].Tags)
	}
}
