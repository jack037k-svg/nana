package metadata

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultExtractor(t *testing.T) {
	ext, err := NewExtractor(DefaultRulesConfig())
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}

	res := ext.Extract("(C108) [アトリエ水無月 (水無月アオイ)] 水彩スケッチ小品集.cbz")
	if res.Title != "水彩スケッチ小品集" {
		t.Fatalf("unexpected title: %q", res.Title)
	}
	want := map[string]bool{
		"event:C108":    false,
		"group:アトリエ水無月": false,
		"artist:水無月アオイ": false,
	}
	for _, tg := range res.Tags {
		if _, ok := want[tg.Raw]; ok {
			want[tg.Raw] = true
		}
	}
	for k, ok := range want {
		if !ok {
			t.Fatalf("missing expected tag %q in %+v", k, res.Tags)
		}
	}

	// Simple single-word filename should remain intact.
	resSimple := ext.Extract("詩.cbz")
	if resSimple.Title != "詩" || len(resSimple.Tags) != 0 {
		t.Fatalf("unexpected simple extraction: %+v", resSimple)
	}
}

func TestPathSegmentRules(t *testing.T) {
	cfg := DefaultRulesConfig()
	cfg.PathSegments = []PathSegmentRule{
		{Index: 0, Namespace: "category", Ignore: []string{"unsorted"}},
		{Index: -1, Namespace: "artist"},
	}
	ext, err := NewExtractor(cfg)
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}

	res := ext.Extract("fantasy/テスト作家/星降る街の図書館 第1巻.cbz")
	if res.Title != "星降る街の図書館 第1巻" {
		t.Fatalf("unexpected title: %q", res.Title)
	}
	foundCat, foundArtist := false, false
	for _, tg := range res.Tags {
		if tg.Raw == "category:fantasy" {
			foundCat = true
		}
		if tg.Raw == "artist:テスト作家" {
			foundArtist = true
		}
	}
	if !foundCat || !foundArtist {
		t.Fatalf("expected path segment tags, got %+v", res.Tags)
	}
}

func TestSequentialTitlePipelineAndKeepTitleIf(t *testing.T) {
	cfg := RulesConfig{
		StripBracketsFromTitle: false,
		PathSegments: []PathSegmentRule{
			{Index: 0, Namespace: "category", Ignore: []string{"unsorted", "inbox", "raw"}},
		},
		RegexRules: []RegexRule{
			{
				Name:           "trailing-page-count",
				Target:         "title",
				Pattern:        `\s*\[\d+[Pp]\]\s*$`,
				NoTag:          true,
				StripFromTitle: true,
			},
			{
				Name:           "leading-artist-bracket",
				Target:         "title",
				Pattern:        `^\[([^\[\]()]+?)\](?:\s+|$)`,
				Namespace:      "artist",
				StripFromTitle: true,
			},
			{
				Name:           "leading-date",
				Target:         "title",
				Pattern:        `^(\d{4}-\d{2}(?:-\d{2})?)(?:\s+|$)`,
				Namespace:      "date",
				StripFromTitle: true,
				KeepTitleIf:    `(?i)^((part|vol\.?|volume|ch\.?|chapter|ep\.?|episode|no\.?|#)\s*\d+|\d+|第?\d+[巻話部回]|その\d+|\(\d+\))$`,
			},
			{
				Name:          "folder-artist-fallback",
				Target:        "relpath",
				Pattern:       `^[^/]+/([^/]+)/`,
				Namespace:     "artist",
				OnlyIfMissing: []string{"artist"},
			},
		},
		TestCases: []RuleTestCase{
			{Path: "comics/Studio 42/Sunrise [120P].cbz", Title: "Sunrise", Tags: []string{"category:comics", "artist:Studio 42"}},
			{Path: "comics/Studio 42/Harbor (Summer) [240P].cbz", Title: "Harbor (Summer)", Tags: []string{"category:comics", "artist:Studio 42"}},
			{Path: "comics/Studio 42/Blue Horizon [310P].cbz", Title: "Blue Horizon", Tags: []string{"category:comics", "artist:Studio 42"}},
			{Path: "comics/Studio 42/Blue Horizon [420P].cbz", Title: "Blue Horizon", Tags: []string{"category:comics", "artist:Studio 42"}},
			{Path: "comics/Studio 42/2025-11 Blue Horizon.cbz", Title: "Blue Horizon", Tags: []string{"category:comics", "artist:Studio 42", "date:2025-11"}},
			{Path: "comics/Studio 42/2025-12-26 Blue Horizon.cbz", Title: "Blue Horizon", Tags: []string{"category:comics", "artist:Studio 42", "date:2025-12-26"}},
			{Path: "comics/Author One/2024-04-18.cbz", Title: "2024-04-18", Tags: []string{"category:comics", "artist:Author One", "date:2024-04-18"}},
			{Path: "comics/Author One/2024-10 Part 10.cbz", Title: "2024-10 Part 10", Tags: []string{"category:comics", "artist:Author One", "date:2024-10"}},
			{Path: "comics/Author One/2025-01-07.cbz", Title: "2025-01-07", Tags: []string{"category:comics", "artist:Author One", "date:2025-01-07"}},
			{Path: "comics/Author One/2025-06 Morning Light.cbz", Title: "Morning Light", Tags: []string{"category:comics", "artist:Author One", "date:2025-06"}},
			{Path: "comics/Author One/Winter Garden [160P].cbz", Title: "Winter Garden", Tags: []string{"category:comics", "artist:Author One"}},
			{Path: "artbooks/[CreatorA] 2025-10 Skyline.cbz", Title: "Skyline", Tags: []string{"category:artbooks", "artist:CreatorA", "date:2025-10"}},
			{Path: "artbooks/[CreatorB] Open Field.cbz", Title: "Open Field", Tags: []string{"category:artbooks", "artist:CreatorB"}},
			// Additional composite edge cases:
			{Path: "comics/Author One/2024-10 Part 10 [100P].cbz", Title: "2024-10 Part 10", Tags: []string{"category:comics", "artist:Author One", "date:2024-10"}},
			{Path: "comics/Author One/2024-04-18 [100P].cbz", Title: "2024-04-18", Tags: []string{"category:comics", "artist:Author One", "date:2024-04-18"}},
			{Path: "artbooks/[CreatorA] 2024-10.cbz", Title: "2024-10", Tags: []string{"category:artbooks", "artist:CreatorA", "date:2024-10"}},
		},
	}

	ext, err := NewExtractor(cfg)
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}

	results := ext.RunTestCases(cfg.TestCases)
	for _, r := range results {
		if !r.Passed {
			t.Errorf("case #%d (%s) failed: title got=%q want=%q, missing=%v, extra=%v",
				r.Index, r.Path, r.GotTitle, r.WantTitle, r.MissingTags, r.ExtraTags)
		}
	}

	// Verify noTag strips title without emitting tags even if pattern has a capture group.
	extNoTag, err := NewExtractor(RulesConfig{
		RegexRules: []RegexRule{{
			Name:           "strip-with-capture",
			Pattern:        `\s*\[(\d+)[Pp]\]\s*$`,
			StripFromTitle: true,
			NoTag:          true,
		}},
	})
	if err != nil {
		t.Fatalf("NewExtractor noTag: %v", err)
	}
	res := extNoTag.Extract("Book [123P].cbz")
	if res.Title != "Book" || len(res.Tags) != 0 || !res.Matched {
		t.Fatalf("unexpected noTag result: %+v", res)
	}
}

func TestRunTestCasesDetectsMismatches(t *testing.T) {
	ext, err := NewExtractor(DefaultRulesConfig())
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}
	res := ext.RunTestCases([]RuleTestCase{
		{Path: "[ArtistA] Book.cbz", Title: "Wrong Title", Tags: []string{"artist:ArtistB"}},
	})
	if len(res) != 1 || res[0].Passed || !res[0].TitleError {
		t.Fatalf("expected failure with TitleError, got %+v", res)
	}
	if len(res[0].MissingTags) != 1 || res[0].MissingTags[0] != "artist:ArtistB" {
		t.Fatalf("unexpected missing tags: %v", res[0].MissingTags)
	}
	if len(res[0].ExtraTags) != 1 || res[0].ExtraTags[0] != "artist:ArtistA" {
		t.Fatalf("unexpected extra tags: %v", res[0].ExtraTags)
	}
}

func TestRulesValidationErrors(t *testing.T) {
	cases := []struct {
		name    string
		rule    RegexRule
		wantErr string
	}{
		{
			name:    "empty pattern",
			rule:    RegexRule{Name: "empty"},
			wantErr: "pattern is required",
		},
		{
			name:    "invalid target",
			rule:    RegexRule{Target: "body", Pattern: `(foo)`},
			wantErr: "invalid target",
		},
		{
			name:    "stripFromTitle on relpath",
			rule:    RegexRule{Target: "relpath", Pattern: `(foo)`, StripFromTitle: true},
			wantErr: `stripFromTitle requires target "title"`,
		},
		{
			name:    "stripFromTitle on explicit filename",
			rule:    RegexRule{Target: "filename", Pattern: `(foo)`, StripFromTitle: true},
			wantErr: `stripFromTitle requires target "title"`,
		},
		{
			name:    "keepTitleIf without stripFromTitle",
			rule:    RegexRule{Target: "title", Pattern: `(foo)`, KeepTitleIf: `^\d+$`},
			wantErr: "keepTitleIf requires stripFromTitle",
		},
		{
			name:    "invalid keepTitleIf regex",
			rule:    RegexRule{Target: "title", Pattern: `(foo)`, StripFromTitle: true, KeepTitleIf: `(?=`},
			wantErr: "keepTitleIf",
		},
		{
			name:    "noTag without stripFromTitle",
			rule:    RegexRule{Pattern: `foo`, NoTag: true},
			wantErr: "noTag rule has no effect",
		},
		{
			name:    "noTag with namespace",
			rule:    RegexRule{Pattern: `(foo)`, StripFromTitle: true, NoTag: true, Namespace: "tag"},
			wantErr: "noTag cannot be combined",
		},
		{
			name:    "group zero rejected",
			rule:    RegexRule{Pattern: `(foo)`, Groups: map[string]string{"0": "artist"}},
			wantErr: "invalid capture group key",
		},
		{
			name:    "group out of range",
			rule:    RegexRule{Pattern: `(foo)`, Groups: map[string]string{"2": "artist"}},
			wantErr: "out of range",
		},
		{
			name:    "missing capture group",
			rule:    RegexRule{Pattern: `foo`, Namespace: "artist"},
			wantErr: "at least one capture group",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := NewExtractor(RulesConfig{RegexRules: []RegexRule{tc.rule}})
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.wantErr)
			}
			if !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("expected error containing %q, got %v", tc.wantErr, err)
			}
		})
	}
}

func TestLoadConfigFromFileRejectsUnknownFields(t *testing.T) {
	tmp := filepath.Join(t.TempDir(), "bad_rules.json")
	if err := os.WriteFile(tmp, []byte(`{"stripBracketsFromTitle": true, "unknownField": 123}`), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}
	if _, err := LoadConfigFromFile(tmp); err == nil {
		t.Fatalf("expected error on unknown JSON field")
	}
}

func TestExtractFolderWithDotsInName(t *testing.T) {
	ext, err := NewExtractor(DefaultRulesConfig())
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}

	dirRes := ext.Extract("comics/[Circle A (Artist B)] Sample Story Vol.1.5")
	if dirRes.Title != "Sample Story Vol.1.5" {
		t.Fatalf("folder title=%q, want %q", dirRes.Title, "Sample Story Vol.1.5")
	}

	cbzRes := ext.Extract("comics/[Circle A (Artist B)] Sample Story Vol.1.5.cbz")
	if cbzRes.Title != "Sample Story Vol.1.5" {
		t.Fatalf("cbz title=%q, want %q", cbzRes.Title, "Sample Story Vol.1.5")
	}
}

func TestRulesExampleFile(t *testing.T) {
	cfgPath := filepath.Join("..", "..", "rules.example.json")
	cfg, err := LoadConfigFromFile(cfgPath)
	if err != nil {
		t.Fatalf("LoadConfigFromFile(%s): %v", cfgPath, err)
	}
	if len(cfg.TestCases) == 0 {
		t.Fatalf("expected rules.example.json to contain at least one testCase")
	}
	ext, err := NewExtractor(cfg)
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}
	results := ext.RunTestCases(cfg.TestCases)
	for _, res := range results {
		if !res.Passed {
			t.Errorf("rules.example.json testCase[%d] failed for %q: gotTitle=%q wantTitle=%q titleErr=%v missingTags=%v extraTags=%v gotTags=%v wantTags=%v",
				res.Index, res.Path, res.GotTitle, res.WantTitle, res.TitleError, res.MissingTags, res.ExtraTags, res.GotTags, res.WantTags)
		}
	}
}

func TestExtractorNilBackslashAndDefaultTagsMatched(t *testing.T) {
	var nilExt *Extractor
	res := nilExt.Extract(`folder\Sample Book.cbz`)
	if res.Title != "Sample Book" || len(res.Tags) != 0 {
		t.Fatalf("nil Extractor unexpected result: %+v", res)
	}
	if nilExt.RunTestCases([]RuleTestCase{{Path: "a.cbz"}}) != nil {
		t.Fatalf("expected nil RunTestCases on nil Extractor")
	}

	ext, err := NewExtractor(RulesConfig{
		PathSegments: []PathSegmentRule{{Index: 0, Namespace: "category"}},
		DefaultTags:  []string{"source:local"},
	})
	if err != nil {
		t.Fatalf("NewExtractor: %v", err)
	}

	// DefaultTags alone must not set Matched=true.
	rootRes := ext.Extract("Plain.cbz")
	if rootRes.Matched {
		t.Fatalf("expected Matched=false when only DefaultTags applied")
	}

	// Windows backslashes normalize consistently across OSes.
	winRes := ext.Extract(`Manga\Story.cbz`)
	if !winRes.Matched || len(winRes.Tags) != 2 {
		t.Fatalf("expected backslash path matched with category + default tag, got %+v", winRes)
	}
}
