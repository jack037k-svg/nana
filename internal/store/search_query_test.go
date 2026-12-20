package store

import (
	"context"
	"reflect"
	"testing"

	"nana/internal/model"
)

func TestParseSearchTokensSpaceOnly(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want []SearchToken
	}{
		{
			name: "empty and whitespace",
			raw:  "   \t\u3000  ",
			want: nil,
		},
		{
			name: "ascii and full-width space split",
			raw:  "  artist:alpha$ \u3000 -sci-fi$   冒険  ",
			want: []SearchToken{
				{Namespace: "artist", Text: "alpha", Exact: true},
				{Text: "sci-fi", Neg: true, Exact: true},
				{Text: "冒険"},
			},
		},
		{
			name: "quoted exact tag and phrase",
			raw:  `"female:short hair"$ -"full color"$ "Morning Light"`,
			want: []SearchToken{
				{Namespace: "female", Text: "short hair", Exact: true},
				{Text: "full color", Neg: true, Exact: true},
				{Text: "morning light"},
			},
		},
		{
			name: "value-only quotes after namespace",
			raw:  `artist:"foo bar"$ -artist:"baz qux" genre:"slice of life$"`,
			want: []SearchToken{
				{Namespace: "artist", Text: "foo bar", Exact: true},
				{Namespace: "artist", Text: "baz qux", Neg: true},
				{Namespace: "genre", Text: "slice of life", Exact: true},
			},
		},
		{
			name: "commas treated as literal characters",
			raw:  "artist:alpha,beta$ a,b",
			want: []SearchToken{
				{Namespace: "artist", Text: "alpha,beta", Exact: true},
				{Text: "a,b"},
			},
		},
		{
			name: "ignores lone minus and empty quotes",
			raw:  `- "" artist:"" ファンタジー`,
			want: []SearchToken{
				{Text: "ファンタジー"},
			},
		},
		{
			name: "unclosed trailing quote preserved as single token",
			raw:  `artist:alpha$ "morning light`,
			want: []SearchToken{
				{Namespace: "artist", Text: "alpha", Exact: true},
				{Text: `"morning light`},
			},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := ParseSearchTokens(tc.raw)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("ParseSearchTokens(%q)\n got: %+v\nwant: %+v", tc.raw, got, tc.want)
			}
		})
	}
}

func TestSearchSpaceDelimiterAndLiteralComma(t *testing.T) {
	ctx := context.Background()
	st := openTestStore(t)

	inputs := []UpsertScanInput{
		{
			RelPath: "a.cbz", Fingerprint: []byte("1000000000000001"), Title: "Morning Light, Vol.1",
			Extension: "cbz", PageCount: 10, AddedAt: 1700000001,
			AutoTags: model.ParseTags("artist:alpha, female:short hair, fantasy"),
		},
		{
			RelPath: "b.cbz", Fingerprint: []byte("1000000000000002"), Title: "Evening Shadow",
			Extension: "cbz", PageCount: 10, AddedAt: 1700000002,
			AutoTags: model.ParseTags("artist:beta, female:glasses, sci-fi"),
		},
		{
			RelPath: "c.cbz", Fingerprint: []byte("1000000000000003"), Title: "a,b literal title",
			Extension: "cbz", PageCount: 10, AddedAt: 1700000003,
			AutoTags: model.ParseTags("artist:alpha, sci-fi"),
		},
	}
	if _, err := st.UpsertScannedBatch(ctx, inputs); err != nil {
		t.Fatalf("UpsertScannedBatch: %v", err)
	}

	// Half-width space AND.
	res, err := st.Search(ctx, SearchParams{Filter: "artist:alpha$ sci-fi$"})
	if err != nil || res.RecordsFiltered != 1 || res.Data[0].Title != "a,b literal title" {
		t.Fatalf("ascii space AND failed: err=%v count=%d", err, res.RecordsFiltered)
	}

	// Full-width space AND.
	resFW, err := st.Search(ctx, SearchParams{Filter: "artist:alpha$\u3000-sci-fi$"})
	if err != nil || resFW.RecordsFiltered != 1 || resFW.Data[0].Title != "Morning Light, Vol.1" {
		t.Fatalf("full-width space AND failed: err=%v count=%d", err, resFW.RecordsFiltered)
	}

	// Quoted tag with space (full quotes and value-only quotes).
	resQ1, err := st.Search(ctx, SearchParams{Filter: `"female:short hair"$`})
	if err != nil || resQ1.RecordsFiltered != 1 || resQ1.Data[0].Title != "Morning Light, Vol.1" {
		t.Fatalf("full quoted tag failed: err=%v count=%d", err, resQ1.RecordsFiltered)
	}
	resQ2, err := st.Search(ctx, SearchParams{Filter: `female:"short hair"$`})
	if err != nil || resQ2.RecordsFiltered != 1 || resQ2.Data[0].Title != "Morning Light, Vol.1" {
		t.Fatalf("value quoted tag failed: err=%v count=%d", err, resQ2.RecordsFiltered)
	}

	// Quoted phrase title.
	resPhrase, err := st.Search(ctx, SearchParams{Filter: `"Morning Light"`})
	if err != nil || resPhrase.RecordsFiltered != 1 || resPhrase.Data[0].Title != "Morning Light, Vol.1" {
		t.Fatalf("quoted phrase failed: err=%v count=%d", err, resPhrase.RecordsFiltered)
	}

	// Literal comma is NOT split into AND("a", "b").
	resComma, err := st.Search(ctx, SearchParams{Filter: "a,b"})
	if err != nil || resComma.RecordsFiltered != 1 || resComma.Data[0].Title != "a,b literal title" {
		t.Fatalf("literal comma search failed: err=%v count=%d", err, resComma.RecordsFiltered)
	}
}
