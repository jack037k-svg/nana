package model

import (
	"strings"
	"unicode"
)

// Tag represents a structured tag (optional namespace + text).
type Tag struct {
	Raw       string `json:"raw"`
	Namespace string `json:"namespace"`
	Text      string `json:"text"`
}

// ParseTags splits a comma-separated tag string into deduplicated structured tags.
func ParseTags(raw string) []Tag {
	if strings.TrimSpace(raw) == "" {
		return []Tag{}
	}
	parts := strings.Split(raw, ",")
	tags := make([]Tag, 0, len(parts))
	seen := make(map[string]struct{}, len(parts))
	for _, p := range parts {
		tag, ok := ParseSingleTag(p)
		if !ok {
			continue
		}
		key := TagKey(tag.Namespace, tag.Text)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		tags = append(tags, tag)
	}
	return tags
}

// ParseSingleTag parses a single "namespace:text" or "text" string.
// Namespace must match ^[a-zA-Z_][\w-]*$ so bare URLs or titles with colons are not split.
func ParseSingleTag(raw string) (Tag, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return Tag{}, false
	}
	ns := ""
	text := trimmed
	if idx := strings.Index(trimmed, ":"); idx > 0 {
		candNS := strings.TrimSpace(trimmed[:idx])
		candText := strings.TrimSpace(trimmed[idx+1:])
		if IsValidTagNamespace(candNS) && candText != "" {
			ns = strings.ToLower(candNS)
			text = candText
			trimmed = ns + ":" + text
		}
	}
	return Tag{
		Raw:       trimmed,
		Namespace: ns,
		Text:      text,
	}, true
}

// IsValidTagNamespace reports whether s matches ^[a-zA-Z_][\w-]*$.
func IsValidTagNamespace(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if i == 0 {
			if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_') {
				return false
			}
		} else {
			if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
				return false
			}
		}
	}
	return true
}

// TagKey returns a canonical case-insensitive key for tag deduplication.
func TagKey(namespace, text string) string {
	return strings.ToLower(strings.TrimSpace(namespace)) + "\x00" + strings.ToLower(strings.TrimSpace(text))
}

// FormatTag joins an optional namespace and text into "namespace:text" or "text".
func FormatTag(namespace, text string) string {
	if namespace != "" {
		return namespace + ":" + text
	}
	return text
}

// FormatTagsRaw joins structured tags into a comma-separated string.
func FormatTagsRaw(tags []Tag) string {
	if len(tags) == 0 {
		return ""
	}
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		if t.Raw != "" {
			out = append(out, t.Raw)
		} else {
			out = append(out, FormatTag(t.Namespace, t.Text))
		}
	}
	return strings.Join(out, ", ")
}

func asciiDigit(r rune) (byte, bool) {
	if r >= '0' && r <= '9' {
		return byte(r), true
	}
	if r >= '０' && r <= '９' {
		return byte('0' + (r - '０')), true
	}
	return 0, false
}

// NaturalSortKey normalizes strings for B-Tree natural ordering (e.g. "Vol 2" < "Vol 10").
// Digit runs (ASCII and fullwidth) are zero-padded to 12 digits and letters are lowercased.
func NaturalSortKey(s string) string {
	if s == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(len(s) + 16)
	runes := []rune(s)
	for i := 0; i < len(runes); {
		if d, ok := asciiDigit(runes[i]); ok {
			var digits strings.Builder
			digits.WriteByte(d)
			j := i + 1
			for j < len(runes) {
				nd, nok := asciiDigit(runes[j])
				if !nok {
					break
				}
				digits.WriteByte(nd)
				j++
			}
			trimmed := strings.TrimLeft(digits.String(), "0")
			if trimmed == "" {
				trimmed = "0"
			}
			if len(trimmed) < 12 {
				b.WriteString(strings.Repeat("0", 12-len(trimmed)))
			}
			b.WriteString(trimmed)
			i = j
			continue
		}
		b.WriteRune(unicode.ToLower(runes[i]))
		i++
	}
	return b.String()
}

// TocEntry represents a chapter/bookmark entry in an archive's table of contents.
type TocEntry struct {
	Name string `json:"name"`
	Page int    `json:"page"`
}

// Archive is the normalized archive representation served by nana.
type Archive struct {
	ID           string     `json:"id"`
	IsTankoubon  bool       `json:"isTankoubon"`
	Title        string     `json:"title"`
	Filename     string     `json:"filename"`
	TagsRaw      string     `json:"tagsRaw"`
	Tags         []Tag      `json:"tags"`
	Summary      string     `json:"summary"`
	IsNew        bool       `json:"isNew"`
	Extension    string     `json:"extension"`
	Progress     int64      `json:"progress"`
	PageCount    int64      `json:"pageCount"`
	LastReadTime int64      `json:"lastReadTime"`
	Size         int64      `json:"size"`
	Toc          []TocEntry `json:"toc"`
}

// SearchResponse is nana's search payload.
type SearchResponse struct {
	Data            []Archive `json:"data"`
	RecordsFiltered int       `json:"recordsFiltered"`
	RecordsTotal    int       `json:"recordsTotal"`
}

// RandomResponse is nana's random archive payload.
type RandomResponse struct {
	Data         []Archive `json:"data"`
	RecordsTotal int       `json:"recordsTotal"`
}

// PageItem represents a page entry for the reader.
type PageItem struct {
	Index int    `json:"index"`
	Path  string `json:"path"`
	URL   string `json:"url"`
}

// FilesResponse is the page list for reading an archive.
type FilesResponse struct {
	Job   int        `json:"job"`
	Pages []PageItem `json:"pages"`
}

// Category is a static or dynamic (search-based) archive collection.
type Category struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Pinned   bool     `json:"pinned"`
	Search   string   `json:"search"`
	Dynamic  bool     `json:"dynamic"`
	Archives []string `json:"archives"`
}

// Tankoubon represents a grouped book/series of archives.
type Tankoubon struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Summary  string   `json:"summary"`
	TagsRaw  string   `json:"tagsRaw"`
	Tags     []Tag    `json:"tags"`
	Archives []string `json:"archives"`
	Progress int64    `json:"progress"`
}

// TankoubonListResponse mirrors GET /api/tankoubons.
type TankoubonListResponse struct {
	Result   []Tankoubon `json:"result"`
	Total    int         `json:"total"`
	Filtered int         `json:"filtered"`
}

// TankoubonFull mirrors GET /api/tankoubons/{id}/full.
type TankoubonFull struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Summary  string    `json:"summary"`
	TagsRaw  string    `json:"tagsRaw"`
	Tags     []Tag     `json:"tags"`
	Archives []Archive `json:"archives"`
	Progress int64     `json:"progress"`
	Total    int       `json:"total"`
	Filtered int       `json:"filtered"`
}

// TagStat mirrors /api/database/stats items.
type TagStat struct {
	Namespace string `json:"namespace"`
	Text      string `json:"text"`
	Weight    int    `json:"weight"`
}

// ServerInfo mirrors GET /api/info.
type ServerInfo struct {
	Name                 string `json:"name"`
	Motd                 string `json:"motd"`
	Version              string `json:"version"`
	VersionName          string `json:"version_name"`
	TotalArchives        int64  `json:"total_archives"`
	TotalPagesRead       int64  `json:"total_pages_read"`
	ServerTracksProgress bool   `json:"server_tracks_progress"`
	NoFunMode            bool   `json:"nofun_mode"`
	ArchivesPerPage      int    `json:"archives_per_page"`
}

// JobStatus mirrors GET /api/jobs/{jobid}.
type JobStatus struct {
	ID        int64          `json:"id"`
	Task      string         `json:"task"`
	State     string         `json:"state"`
	Notes     map[string]any `json:"notes,omitempty"`
	Error     string         `json:"error,omitempty"`
	CreatedAt int64          `json:"created_at"`
	UpdatedAt int64          `json:"updated_at"`
}

// SystemStatus summarizes library health, storage usage, and scanner configuration for the management dashboard.
type SystemStatus struct {
	TotalArchives       int64 `json:"total_archives"`
	MissingArchives     int64 `json:"missing_archives"`
	TotalPagesRead      int64 `json:"total_pages_read"`
	DBBytes             int64 `json:"db_bytes"`
	CoversCount         int   `json:"covers_count"`
	CoversBytes         int64 `json:"covers_bytes"`
	MissingCoversCount  int   `json:"missing_covers_count"`
	PageCacheCount      int   `json:"page_cache_count"`
	PageCacheBytes      int64 `json:"page_cache_bytes"`
	PageCacheLimitBytes int64 `json:"page_cache_limit_bytes"`
	OrphanThumbsCount   int   `json:"orphan_thumbs_count"`
	OrphanThumbsBytes   int64 `json:"orphan_thumbs_bytes"`
	ScannerRunning      bool  `json:"scanner_running"`
	WatchFS             bool  `json:"watch_fs"`
	ScanIntervalSec     int64 `json:"scan_interval_sec"`
	RulesCount          int   `json:"rules_count"`
}

// MissingArchive describes an archive currently marked missing on disk (awaiting 24h auto-purge).
type MissingArchive struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	RelPath      string `json:"relPath"`
	FileSize     int64  `json:"fileSize"`
	PageCount    int64  `json:"pageCount"`
	MissingSince int64  `json:"missingSince"`
	AutoPurgeAt  int64  `json:"autoPurgeAt"`
}

// CacheClearResult reports how many cache files and bytes were freed.
type CacheClearResult struct {
	Target       string `json:"target"`
	RemovedFiles int    `json:"removed_files"`
	FreedBytes   int64  `json:"freed_bytes"`
	Success      int    `json:"success"`
}

// MetadataExtractPreview represents the result of re-evaluating path metadata rules on an archive.
type MetadataExtractPreview struct {
	Title      string `json:"title"`
	TagsRaw    string `json:"tagsRaw"`
	Tags       []Tag  `json:"tags"`
	RelPath    string `json:"relPath"`
	NewTags    string `json:"new_tags,omitempty"`
	Matched    bool   `json:"matched"`
}
