package metadata

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"nana/internal/archive"
	"nana/internal/model"
)

// PathSegmentRule maps a directory segment of relpath (relative to ContentDir) to a tag namespace.
// Index >= 0 counts from root (0 = top folder); Index < 0 counts from the archive's parent (-1 = parent dir).
type PathSegmentRule struct {
	Index     int      `json:"index"`
	Namespace string   `json:"namespace"`
	Ignore    []string `json:"ignore,omitempty"`
}

// RegexRule extracts one or more tags and/or strips noise tokens from a filename, working title, or relative path.
type RegexRule struct {
	Name           string            `json:"name,omitempty"`
	Target         string            `json:"target,omitempty"` // "filename" (default), "title", or "relpath"
	Pattern        string            `json:"pattern"`
	Namespace      string            `json:"namespace,omitempty"` // used when Groups is empty (group 1)
	Groups         map[string]string `json:"groups,omitempty"`    // capture group index ("1","2",...) -> namespace
	OnlyIfMissing  []string          `json:"onlyIfMissing,omitempty"`
	StripFromTitle bool              `json:"stripFromTitle,omitempty"`
	KeepTitleIf    string            `json:"keepTitleIf,omitempty"` // RE2 regex: skip stripping if remaining title matches
	NoTag          bool              `json:"noTag,omitempty"`       // strip-only rule: never emit tags
}

// RuleTestCase defines a declarative verification case embedded in rules.json.
type RuleTestCase struct {
	Path  string   `json:"path"`
	Title string   `json:"title,omitempty"`
	Tags  []string `json:"tags"`
}

// TestCaseResult holds the outcome of verifying a single RuleTestCase against an Extractor.
type TestCaseResult struct {
	Index       int
	Path        string
	Passed      bool
	GotTitle    string
	WantTitle   string
	TitleError  bool
	GotTags     []string
	WantTags    []string
	MissingTags []string
	ExtraTags   []string
}

// RulesConfig defines declarative path-based metadata extraction rules.
type RulesConfig struct {
	Schema                 string            `json:"$schema,omitempty"`
	StripBracketsFromTitle bool              `json:"stripBracketsFromTitle"`
	PathSegments           []PathSegmentRule `json:"pathSegments,omitempty"`
	RegexRules             []RegexRule       `json:"regexRules,omitempty"`
	DefaultTags            []string          `json:"defaultTags,omitempty"`
	TestCases              []RuleTestCase    `json:"testCases,omitempty"`
}

type compiledPathSegmentRule struct {
	index     int
	namespace string
	ignore    map[string]struct{}
}

type compiledRegexRule struct {
	rule          RegexRule
	target        string // normalized: "filename", "title", or "relpath"
	onlyIfMissing []string
	re            *regexp.Regexp
	keepTitleRE   *regexp.Regexp
	groups        map[int]string
	groupOrder    []int
}

// Extractor evaluates compiled path metadata rules against archive relative paths.
type Extractor struct {
	cfg          RulesConfig
	pathSegments []compiledPathSegmentRule
	regexRules   []compiledRegexRule
	defaultTag   []model.Tag
}

// ExtractResult holds the extracted title and auto tags for a CBZ relative path.
type ExtractResult struct {
	Title   string
	Tags    []model.Tag
	Matched bool
}

// RuleCount returns the total number of configured path-segment and regex rules.
func (e *Extractor) RuleCount() int {
	if e == nil {
		return 0
	}
	return len(e.cfg.PathSegments) + len(e.regexRules)
}

// DefaultRulesConfig returns sensible default rules for common doujinshi / comic filenames
// such as "(C108) [Group (Artist)] Title.cbz" and "[Artist] Title.cbz".
func DefaultRulesConfig() RulesConfig {
	return RulesConfig{
		StripBracketsFromTitle: true,
		RegexRules: []RegexRule{
			{
				Name:      "leading-event",
				Target:    "filename",
				Pattern:   `^\(([^()]+)\)`,
				Namespace: "event",
			},
			{
				Name:    "group-and-artist",
				Target:  "filename",
				Pattern: `\[([^\[\]()]+?)\s*\(([^()]+?)\)\]`,
				Groups: map[string]string{
					"1": "group",
					"2": "artist",
				},
			},
			{
				Name:          "artist-only-bracket",
				Target:        "filename",
				Pattern:       `\[([^\[\]()]+?)\]`,
				Namespace:     "artist",
				OnlyIfMissing: []string{"artist", "group"},
			},
		},
	}
}

// LoadConfigFromFile reads and strictly decodes a RulesConfig JSON file.
func LoadConfigFromFile(rulesPath string) (RulesConfig, error) {
	if strings.TrimSpace(rulesPath) == "" {
		return DefaultRulesConfig(), nil
	}
	data, err := os.ReadFile(rulesPath)
	if err != nil {
		return RulesConfig{}, fmt.Errorf("read rules %q: %w", rulesPath, err)
	}
	var cfg RulesConfig
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&cfg); err != nil {
		return RulesConfig{}, fmt.Errorf("parse rules %q: %w", rulesPath, err)
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return RulesConfig{}, fmt.Errorf("parse rules %q: unexpected trailing content", rulesPath)
	}
	return cfg, nil
}

// LoadFromFile loads RulesConfig from a JSON file. If path is empty, returns default rules.
func LoadFromFile(rulesPath string) (*Extractor, error) {
	cfg, err := LoadConfigFromFile(rulesPath)
	if err != nil {
		return nil, err
	}
	return NewExtractor(cfg)
}

// NewExtractor compiles and validates a RulesConfig into a reusable thread-safe Extractor.
func NewExtractor(cfg RulesConfig) (*Extractor, error) {
	compiledSegs := make([]compiledPathSegmentRule, 0, len(cfg.PathSegments))
	for i, seg := range cfg.PathSegments {
		ns := strings.ToLower(strings.TrimSpace(seg.Namespace))
		if ns != "" && !model.IsValidTagNamespace(ns) {
			return nil, fmt.Errorf("pathSegment rule #%d: invalid namespace %q", i, seg.Namespace)
		}
		var ignoreSet map[string]struct{}
		if len(seg.Ignore) > 0 {
			ignoreSet = make(map[string]struct{}, len(seg.Ignore))
			for _, ig := range seg.Ignore {
				if trimmed := strings.ToLower(strings.TrimSpace(ig)); trimmed != "" {
					ignoreSet[trimmed] = struct{}{}
				}
			}
		}
		compiledSegs = append(compiledSegs, compiledPathSegmentRule{
			index:     seg.Index,
			namespace: ns,
			ignore:    ignoreSet,
		})
	}

	compiled := make([]compiledRegexRule, 0, len(cfg.RegexRules))
	for i, r := range cfg.RegexRules {
		label := fmt.Sprintf("regex rule #%d", i)
		if strings.TrimSpace(r.Name) != "" {
			label = fmt.Sprintf("regex rule #%d (%s)", i, r.Name)
		}

		if strings.TrimSpace(r.Pattern) == "" {
			return nil, fmt.Errorf("%s: pattern is required", label)
		}

		target := strings.ToLower(strings.TrimSpace(r.Target))
		if target == "" {
			if r.StripFromTitle {
				target = "title"
			} else {
				target = "filename"
			}
		}
		switch target {
		case "filename", "title", "relpath":
		default:
			return nil, fmt.Errorf("%s: invalid target %q (must be \"filename\", \"title\", or \"relpath\")", label, r.Target)
		}

		if r.StripFromTitle && target != "title" {
			return nil, fmt.Errorf("%s: stripFromTitle requires target \"title\" (got %q)", label, r.Target)
		}
		if strings.TrimSpace(r.KeepTitleIf) != "" && !r.StripFromTitle {
			return nil, fmt.Errorf("%s: keepTitleIf requires stripFromTitle: true", label)
		}
		if r.NoTag {
			if !r.StripFromTitle {
				return nil, fmt.Errorf("%s: noTag rule has no effect without stripFromTitle: true", label)
			}
			if strings.TrimSpace(r.Namespace) != "" || len(r.Groups) > 0 {
				return nil, fmt.Errorf("%s: noTag cannot be combined with namespace or groups", label)
			}
		}

		re, err := regexp.Compile(r.Pattern)
		if err != nil {
			return nil, fmt.Errorf("compile %s: %w", label, err)
		}

		var keepTitleRE *regexp.Regexp
		if strings.TrimSpace(r.KeepTitleIf) != "" {
			keepTitleRE, err = regexp.Compile(r.KeepTitleIf)
			if err != nil {
				return nil, fmt.Errorf("compile %s keepTitleIf: %w", label, err)
			}
		}

		groups := make(map[int]string)
		var groupOrder []int
		if !r.NoTag {
			numSubexp := re.NumSubexp()
			if len(r.Groups) > 0 {
				for k, ns := range r.Groups {
					idx, err := strconv.Atoi(strings.TrimSpace(k))
					if err != nil || idx <= 0 {
						return nil, fmt.Errorf("%s: invalid capture group key %q (must be integer >= 1)", label, k)
					}
					if idx > numSubexp {
						return nil, fmt.Errorf("%s: capture group %d out of range (pattern has %d groups)", label, idx, numSubexp)
					}
					gns := strings.ToLower(strings.TrimSpace(ns))
					if gns != "" && !model.IsValidTagNamespace(gns) {
						return nil, fmt.Errorf("%s: invalid namespace %q for group %d", label, ns, idx)
					}
					groups[idx] = gns
					groupOrder = append(groupOrder, idx)
				}
				sort.Ints(groupOrder)
			} else {
				if numSubexp < 1 {
					return nil, fmt.Errorf("%s: pattern must contain at least one capture group (or set noTag: true)", label)
				}
				ns := strings.ToLower(strings.TrimSpace(r.Namespace))
				if ns != "" && !model.IsValidTagNamespace(ns) {
					return nil, fmt.Errorf("%s: invalid namespace %q", label, r.Namespace)
				}
				groups[1] = ns
				groupOrder = []int{1}
			}
		}

		var onlyIfMissing []string
		for _, ns := range r.OnlyIfMissing {
			if n := strings.ToLower(strings.TrimSpace(ns)); n != "" {
				onlyIfMissing = append(onlyIfMissing, n)
			}
		}

		compiled = append(compiled, compiledRegexRule{
			rule:          r,
			target:        target,
			onlyIfMissing: onlyIfMissing,
			re:            re,
			keepTitleRE:   keepTitleRE,
			groups:        groups,
			groupOrder:    groupOrder,
		})
	}

	var defTags []model.Tag
	for _, raw := range cfg.DefaultTags {
		if t, ok := model.ParseSingleTag(raw); ok {
			defTags = append(defTags, t)
		}
	}

	return &Extractor{
		cfg:          cfg,
		pathSegments: compiledSegs,
		regexRules:   compiled,
		defaultTag:   defTags,
	}, nil
}

var (
	leadingEventRE = regexp.MustCompile(`^\s*\([^()]+\)\s*`)
	bracketBlockRE = regexp.MustCompile(`\s*\[[^\[\]]+\]\s*`)
	multiSpaceRE   = regexp.MustCompile(`\s{2,}`)
)

// Extract computes the title and auto tags from a normalized relative path.
func (e *Extractor) Extract(relPath string) ExtractResult {
	slashPath := strings.TrimPrefix(path.Clean("/"+strings.ReplaceAll(filepath.ToSlash(relPath), `\`, "/")), "/")
	base := path.Base(slashPath)
	stem := base
	if archive.IsSupportedArchiveExt(base) {
		stem = base[:len(base)-len(path.Ext(base))]
	}
	if e == nil {
		return ExtractResult{Title: stem, Tags: []model.Tag{}}
	}

	dirPart := path.Dir(slashPath)
	var dirs []string
	if dirPart != "." && dirPart != "/" && dirPart != "" {
		dirs = strings.Split(dirPart, "/")
	}

	tags := make([]model.Tag, 0, 8)
	seenKey := make(map[string]struct{})
	seenNS := make(map[string]bool)
	matched := false

	addTag := func(ns, text string, countsAsMatch bool) {
		ns = strings.ToLower(strings.TrimSpace(ns))
		text = strings.TrimSpace(text)
		if text == "" {
			return
		}
		key := model.TagKey(ns, text)
		if _, dup := seenKey[key]; dup {
			return
		}
		seenKey[key] = struct{}{}
		if ns != "" {
			seenNS[ns] = true
		}
		tags = append(tags, model.Tag{Raw: model.FormatTag(ns, text), Namespace: ns, Text: text})
		if countsAsMatch {
			matched = true
		}
	}

	// 1. Directory segment rules.
	for _, segRule := range e.pathSegments {
		if len(dirs) == 0 {
			continue
		}
		idx := segRule.index
		if idx < 0 {
			idx = len(dirs) + idx
		}
		if idx < 0 || idx >= len(dirs) {
			continue
		}
		seg := strings.TrimSpace(dirs[idx])
		if seg == "" {
			continue
		}
		if segRule.ignore != nil {
			if _, skip := segRule.ignore[strings.ToLower(seg)]; skip {
				continue
			}
		}
		addTag(segRule.namespace, seg, true)
	}

	// 2. Regex rules on filename stem, working title, or full relpath.
	workingTitle := stem
	for _, cr := range e.regexRules {
		skip := false
		for _, ns := range cr.onlyIfMissing {
			if seenNS[ns] {
				skip = true
				break
			}
		}
		if skip {
			continue
		}

		target := stem
		switch cr.target {
		case "title":
			target = workingTitle
		case "relpath":
			target = slashPath
		}

		loc := cr.re.FindStringSubmatchIndex(target)
		if len(loc) == 0 {
			continue
		}

		if !cr.rule.NoTag {
			for _, gIdx := range cr.groupOrder {
				startIdx := 2 * gIdx
				if startIdx+1 < len(loc) && loc[startIdx] >= 0 && loc[startIdx+1] >= loc[startIdx] {
					addTag(cr.groups[gIdx], target[loc[startIdx]:loc[startIdx+1]], true)
				}
			}
		}

		if cr.rule.StripFromTitle {
			candidate := workingTitle[:loc[0]] + " " + workingTitle[loc[1]:]
			candidate = strings.TrimSpace(multiSpaceRE.ReplaceAllString(candidate, " "))
			if candidate != "" && (cr.keepTitleRE == nil || !cr.keepTitleRE.MatchString(candidate)) {
				if candidate != workingTitle {
					workingTitle = candidate
					matched = true
				}
			}
		}
	}

	// 3. Default static tags (do not mark Matched=true on their own).
	for _, t := range e.defaultTag {
		addTag(t.Namespace, t.Text, false)
	}

	// 4. Optional legacy bracket stripping on remaining title.
	title := workingTitle
	if e.cfg.StripBracketsFromTitle {
		cleaned := leadingEventRE.ReplaceAllString(title, "")
		cleaned = bracketBlockRE.ReplaceAllString(cleaned, " ")
		cleaned = strings.TrimSpace(multiSpaceRE.ReplaceAllString(cleaned, " "))
		if cleaned != "" {
			title = cleaned
		}
	}

	return ExtractResult{
		Title:   title,
		Tags:    tags,
		Matched: matched,
	}
}

// RunTestCases evaluates declarative RuleTestCases against this Extractor.
func (e *Extractor) RunTestCases(cases []RuleTestCase) []TestCaseResult {
	if e == nil {
		return nil
	}
	results := make([]TestCaseResult, 0, len(cases))
	for i, tc := range cases {
		extRes := e.Extract(tc.Path)

		gotMap := make(map[string]string, len(extRes.Tags))
		gotTags := make([]string, 0, len(extRes.Tags))
		for _, tg := range extRes.Tags {
			key := model.TagKey(tg.Namespace, tg.Text)
			gotMap[key] = tg.Raw
			gotTags = append(gotTags, tg.Raw)
		}

		wantMap := make(map[string]string, len(tc.Tags))
		wantTags := make([]string, 0, len(tc.Tags))
		for _, raw := range tc.Tags {
			tg, ok := model.ParseSingleTag(raw)
			if !ok {
				continue
			}
			key := model.TagKey(tg.Namespace, tg.Text)
			if _, dup := wantMap[key]; !dup {
				wantMap[key] = tg.Raw
				wantTags = append(wantTags, tg.Raw)
			}
		}

		var missing, extra []string
		for key, raw := range wantMap {
			if _, ok := gotMap[key]; !ok {
				missing = append(missing, raw)
			}
		}
		for key, raw := range gotMap {
			if _, ok := wantMap[key]; !ok {
				extra = append(extra, raw)
			}
		}
		sort.Strings(missing)
		sort.Strings(extra)

		titleErr := tc.Title != "" && extRes.Title != tc.Title
		passed := !titleErr && len(missing) == 0 && len(extra) == 0

		results = append(results, TestCaseResult{
			Index:       i,
			Path:        tc.Path,
			Passed:      passed,
			GotTitle:    extRes.Title,
			WantTitle:   tc.Title,
			TitleError:  titleErr,
			GotTags:     gotTags,
			WantTags:    wantTags,
			MissingTags: missing,
			ExtraTags:   extra,
		})
	}
	return results
}
