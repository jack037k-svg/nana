package store

import (
	"context"
	"crypto/sha256"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"nana/internal/model"
)

func seedSyntheticStore(tb testing.TB, total int) *Store {
	tb.Helper()
	ctx := context.Background()
	dbPath := filepath.Join(tb.TempDir(), "bench.db")
	st, err := Open(Options{
		DBPath:          dbPath,
		ReaderConns:     4,
		ArchivesPerPage: 100,
		MaxMemoryMB:     32,
	})
	if err != nil {
		tb.Fatalf("Open: %v", err)
	}
	tb.Cleanup(func() {
		_ = st.Close()
	})

	const batchSize = 500
	now := time.Now().Unix()

	hiddenCount := 600
	if total < 600 {
		hiddenCount = 24
	}
	hiddenTags := make([]model.Tag, 0, hiddenCount)
	for i := 0; i < hiddenCount; i++ {
		hiddenTags = append(hiddenTags, model.Tag{
			Namespace: "auto_meta",
			Text:      fmt.Sprintf("h_%04d", i),
		})
	}

	for base := 0; base < total; base += batchSize {
		end := base + batchSize
		if end > total {
			end = total
		}
		batch := make([]UpsertScanInput, 0, end-base)
		for i := base; i < end; i++ {
			fp := sha256.Sum256([]byte(fmt.Sprintf("synthetic-book-%05d", i)))
			tags := make([]model.Tag, 0, 18)
			tags = append(tags,
				model.Tag{Namespace: "artist", Text: fmt.Sprintf("creator_%03d", i%500)},
				model.Tag{Namespace: "category", Text: fmt.Sprintf("cat_%02d", i%10)},
				model.Tag{Namespace: "language", Text: fmt.Sprintf("lang_%d", i%5)},
				model.Tag{Namespace: "genre", Text: fmt.Sprintf("genre_%02d", i%40)},
				model.Tag{Namespace: "theme", Text: fmt.Sprintf("theme_%03d", i%200)},
				model.Tag{Namespace: "series", Text: fmt.Sprintf("series_%03d", i%300)},
			)
			for h := 0; h < 12; h++ {
				tags = append(tags, model.Tag{
					Namespace: "auto_meta",
					Text:      fmt.Sprintf("h_%04d", (i*7+h)%hiddenCount),
				})
			}
			batch = append(batch, UpsertScanInput{
				RelPath:     fmt.Sprintf("cat_%02d/creator_%03d/book_%05d.cbz", i%10, i%500, i),
				Fingerprint: fp[:],
				FileSize:    int64(20_000_000 + (i%50)*1_000_000),
				FileMtimeNs: (now - int64(total-i)*60) * 1e9,
				Title:       fmt.Sprintf("Synthetic Anthology Vol %05d", i),
				Extension:   "cbz",
				PageCount:   int64(20 + i%180),
				AddedAt:     now - int64(total-i)*60,
				AutoTags:    tags,
			})
		}
		if _, err := st.UpsertScannedBatch(ctx, batch); err != nil {
			tb.Fatalf("UpsertScannedBatch: %v", err)
		}
	}

	if _, err := st.SetTagsVisibility(ctx, true, hiddenTags, nil); err != nil {
		tb.Fatalf("SetTagsVisibility(hide): %v", err)
	}
	return st
}

func TestSyntheticBenchmarkFixture(t *testing.T) {
	ctx := context.Background()
	st := seedSyntheticStore(t, 40)

	res, err := st.Search(ctx, SearchParams{SortBy: "date_added", Order: "desc", Limit: 20})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(res.Data) != 20 {
		t.Fatalf("Search returned %d items, want 20", len(res.Data))
	}

	stats, err := st.TagStats(ctx, 1, false, "")
	if err != nil {
		t.Fatalf("TagStats: %v", err)
	}
	if len(stats) == 0 {
		t.Fatalf("TagStats returned empty slice")
	}
}

func BenchmarkStore10k(b *testing.B) {
	if testing.Short() {
		b.Skip("skipping 10k store benchmark in short mode")
	}
	ctx := context.Background()
	st := seedSyntheticStore(b, 10000)

	b.ResetTimer()

	b.Run("Search_AddedDesc", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{SortBy: "date_added", Order: "desc", Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_AddedAsc", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{SortBy: "date_added", Order: "asc", Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_TitleAsc", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{SortBy: "title", Order: "asc", Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_ArtistAsc", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{SortBy: "artist", Order: "asc", Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_TagExact", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{Filter: "artist:creator_001$", Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_FTS", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{Filter: "Anthology", Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_FTSIncludeHidden", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{Filter: "h_0010", IncludeHiddenTags: true, Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("Search_UntaggedOnly", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.Search(ctx, SearchParams{UntaggedOnly: true, Limit: 100}); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("SearchRandom", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.SearchRandom(ctx, SearchParams{}, 20); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("TagStats_Cold", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			st.tagStatsGen.Add(1)
			if _, err := st.TagStats(ctx, 1, false, ""); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("TagStats_Warm", func(b *testing.B) {
		if _, err := st.TagStats(ctx, 1, false, ""); err != nil {
			b.Fatal(err)
		}
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if _, err := st.TagStats(ctx, 1, false, ""); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("TagStats_CategoryCold", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			st.tagStatsGen.Add(1)
			if _, err := st.TagStats(ctx, 1, false, "cat_00"); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("TagStats_CategoryWarm", func(b *testing.B) {
		if _, err := st.TagStats(ctx, 1, false, "cat_00"); err != nil {
			b.Fatal(err)
		}
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if _, err := st.TagStats(ctx, 1, false, "cat_00"); err != nil {
				b.Fatal(err)
			}
		}
	})

	artist24 := make([]string, 24)
	for i := 0; i < len(artist24); i++ {
		artist24[i] = fmt.Sprintf("artist:creator_%03d$", i)
	}

	b.Run("TagPreviews_24Artists", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.TagPreviews(ctx, artist24, 12, false, ""); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("TagPreviews_24ArtistsCategory", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := st.TagPreviews(ctx, artist24, 12, false, "cat_00"); err != nil {
				b.Fatal(err)
			}
		}
	})

	b.Run("SetTagsVisibility_2k", func(b *testing.B) {
		langTag := []model.Tag{{Namespace: "language", Text: "lang_0"}}
		for i := 0; i < b.N; i++ {
			hidden := i%2 == 0
			if _, err := st.SetTagsVisibility(ctx, hidden, langTag, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
}
