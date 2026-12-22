package api

import (
	"encoding/json"

	"nana/internal/model"
	"nana/internal/store"
)

// archiveDTO mirrors model.Archive with explicit documentation for generated clients.
type archiveDTO struct {
	ID           string           `json:"id" doc:"Public archive identifier"`
	Title        string           `json:"title" doc:"Archive title"`
	Filename     string           `json:"filename" doc:"Path relative to the content root"`
	TagsRaw      string           `json:"tagsRaw" doc:"Derived comma-separated visible tag list (namespace:text entries)"`
	Tags         []model.Tag      `json:"tags" nullable:"false" doc:"Visible (non-suppressed, not hidden) tags with their source (auto, manual, or tagger)"`
	HiddenTags   []model.Tag      `json:"hiddenTags" nullable:"false" doc:"Globally hidden tags with their source; populated only on single-archive responses, empty in list responses"`
	Summary      string           `json:"summary" doc:"Archive summary"`
	IsNew        bool             `json:"isNew" doc:"Whether the archive is marked new"`
	IsFavorite   bool             `json:"isFavorite" doc:"Whether the archive is favorited"`
	FavoritedAt  int64            `json:"favoritedAt" doc:"Favorite timestamp in Unix seconds (0 when not favorited)" example:"1700000000"`
	Extension    string           `json:"extension" doc:"Archive extension such as cbz, zip, or dir for image folders" example:"cbz"`
	Progress     int64            `json:"progress" doc:"Reading progress: current page number (0 when unread)"`
	PageCount    int64            `json:"pageCount" doc:"Number of image pages"`
	LastReadTime int64            `json:"lastReadTime" doc:"Last read timestamp in Unix seconds (0 when never read)"`
	Size         int64            `json:"size" doc:"Archive file size in bytes"`
	Toc          []model.TocEntry `json:"toc" nullable:"false" doc:"Table-of-contents entries"`
}

func toArchiveDTO(a model.Archive) archiveDTO {
	tags := a.Tags
	if tags == nil {
		tags = []model.Tag{}
	}
	hiddenTags := a.HiddenTags
	if hiddenTags == nil {
		hiddenTags = []model.Tag{}
	}
	toc := a.Toc
	if toc == nil {
		toc = []model.TocEntry{}
	}
	return archiveDTO{
		ID: a.ID, Title: a.Title, Filename: a.Filename, TagsRaw: a.TagsRaw, Tags: tags, HiddenTags: hiddenTags,
		Summary: a.Summary, IsNew: a.IsNew, IsFavorite: a.IsFavorite, FavoritedAt: a.FavoritedAt,
		Extension: a.Extension, Progress: a.Progress, PageCount: a.PageCount,
		LastReadTime: a.LastReadTime, Size: a.Size, Toc: toc,
	}
}

func toArchiveDTOs(in []model.Archive) []archiveDTO {
	out := make([]archiveDTO, len(in))
	for i, a := range in {
		out[i] = toArchiveDTO(a)
	}
	return out
}

type pageItemDTO struct {
	Index int    `json:"index" doc:"1-based page index in reading order"`
	Path  string `json:"path" doc:"Entry path inside the archive"`
	URL   string `json:"url" doc:"URL of the page image endpoint (relative to the API base)"`
}

type pagesOutput struct {
	Body struct {
		Pages []pageItemDTO `json:"pages" nullable:"false" doc:"Pages in reading order"`
	}
}

type serverInfoDTO struct {
	Name                 string `json:"name" doc:"Server/application name" example:"nana"`
	Version              string `json:"version" doc:"Server version" example:"2.0.0"`
	TotalArchives        int64  `json:"totalArchives" doc:"Number of archived items in the library"`
	TotalPagesRead       int64  `json:"totalPagesRead" doc:"Total pages read across the library"`
	ServerTracksProgress bool   `json:"serverTracksProgress" doc:"Whether reading progress is tracked on the server"`
	ArchivesPerPage      int    `json:"archivesPerPage" doc:"Default page size for archive listings"`
}

func toServerInfoDTO(in model.ServerInfo) serverInfoDTO {
	return serverInfoDTO{
		Name: in.Name, Version: in.Version, TotalArchives: in.TotalArchives,
		TotalPagesRead: in.TotalPagesRead, ServerTracksProgress: in.ServerTracksProgress,
		ArchivesPerPage: in.ArchivesPerPage,
	}
}

type systemStatusDTO struct {
	TotalArchives       int64 `json:"totalArchives" doc:"Number of archived items in the library"`
	MissingArchives     int64 `json:"missingArchives" doc:"Number of archives whose files are currently missing"`
	TotalPagesRead      int64 `json:"totalPagesRead" doc:"Total pages read across the library"`
	DBBytes             int64 `json:"dbBytes" doc:"Database size in bytes"`
	CoversCount         int   `json:"coversCount" doc:"Number of cached cover thumbnails"`
	CoversBytes         int64 `json:"coversBytes" doc:"Cover thumbnail cache size in bytes"`
	MissingCoversCount  int   `json:"missingCoversCount" doc:"Number of archives without a cached cover"`
	PageCacheCount      int   `json:"pageCacheCount" doc:"Number of cached page thumbnails"`
	PageCacheBytes      int64 `json:"pageCacheBytes" doc:"Page thumbnail cache size in bytes"`
	PageCacheLimitBytes int64 `json:"pageCacheLimitBytes" doc:"Page thumbnail cache size limit in bytes"`
	OrphanThumbsCount   int   `json:"orphanThumbsCount" doc:"Number of orphaned thumbnail files"`
	OrphanThumbsBytes   int64 `json:"orphanThumbsBytes" doc:"Orphaned thumbnail size in bytes"`
	ScannerRunning      bool  `json:"scannerRunning" doc:"Whether a library scan is currently running"`
	WatchFS             bool  `json:"watchFS" doc:"Whether filesystem watching is enabled"`
	ScanIntervalSec     int64 `json:"scanIntervalSec" doc:"Periodic scan interval in seconds (0 when disabled)"`
	RulesCount          int   `json:"rulesCount" doc:"Number of loaded path metadata rules"`
}

func toSystemStatusDTO(in model.SystemStatus) systemStatusDTO {
	return systemStatusDTO{
		TotalArchives: in.TotalArchives, MissingArchives: in.MissingArchives,
		TotalPagesRead: in.TotalPagesRead, DBBytes: in.DBBytes, CoversCount: in.CoversCount,
		CoversBytes: in.CoversBytes, MissingCoversCount: in.MissingCoversCount,
		PageCacheCount: in.PageCacheCount, PageCacheBytes: in.PageCacheBytes,
		PageCacheLimitBytes: in.PageCacheLimitBytes, OrphanThumbsCount: in.OrphanThumbsCount,
		OrphanThumbsBytes: in.OrphanThumbsBytes, ScannerRunning: in.ScannerRunning,
		WatchFS: in.WatchFS, ScanIntervalSec: in.ScanIntervalSec, RulesCount: in.RulesCount,
	}
}

type taggerReconcileDTO struct {
	ArchiveID       string   `json:"archiveId" doc:"Archive public ID"`
	Inserted        []string `json:"inserted" nullable:"false" doc:"Tags newly inserted with source 'tagger'"`
	Deleted         []string `json:"deleted" nullable:"false" doc:"Previously tagger-owned tags removed because they were absent from the desired set"`
	SkippedExisting []string `json:"skippedExisting" nullable:"false" doc:"Desired tags already present under another source (manual or auto) and left unchanged"`
	Suppressed      []string `json:"suppressed" nullable:"false" doc:"Desired tags blocked by a suppressed row (previously removed by the user)"`
}

func tagRaws(tags []model.Tag) []string {
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		out = append(out, model.FormatTag(t.Namespace, t.Text))
	}
	return out
}

func toTaggerReconcileDTO(archiveID string, r store.TaggerReconcileResult) taggerReconcileDTO {
	return taggerReconcileDTO{
		ArchiveID:       archiveID,
		Inserted:        tagRaws(r.Inserted),
		Deleted:         tagRaws(r.Deleted),
		SkippedExisting: tagRaws(r.SkippedExisting),
		Suppressed:      tagRaws(r.Suppressed),
	}
}

type tagStatDTO struct {
	Namespace string `json:"namespace" doc:"Tag namespace (empty for plain tags)"`
	Text      string `json:"text" doc:"Tag text"`
	Count     int    `json:"count" doc:"Number of archives carrying this tag"`
	Hidden    bool   `json:"hidden" doc:"Whether this tag is globally hidden"`
}

type cacheClearResultDTO struct {
	Target       string `json:"target" doc:"Cache cleared: pageThumbs or orphanThumbs"`
	RemovedFiles int    `json:"removedFiles" doc:"Number of files removed"`
	FreedBytes   int64  `json:"freedBytes" doc:"Bytes freed"`
	Success      int    `json:"success" doc:"1 when the operation succeeded"`
}

type metadataExtractDTO struct {
	Title   string      `json:"title" doc:"Title after path-rule evaluation"`
	TagsRaw string      `json:"tagsRaw" doc:"Derived comma-separated tag list"`
	Tags    []model.Tag `json:"tags" nullable:"false" doc:"Tags after path-rule evaluation"`
	RelPath string      `json:"relPath" doc:"Path relative to the content root"`
	Matched bool        `json:"matched" doc:"Whether any path rule matched"`
	Applied bool        `json:"applied" doc:"Whether the preview was applied to the archive"`
}

func toMetadataExtractDTO(p model.MetadataExtractPreview, applied bool) metadataExtractDTO {
	tags := p.Tags
	if tags == nil {
		tags = []model.Tag{}
	}
	return metadataExtractDTO{
		Title: p.Title, TagsRaw: p.TagsRaw, Tags: tags, RelPath: p.RelPath,
		Matched: p.Matched, Applied: applied,
	}
}

type jobProgressDTO struct {
	Processed int64 `json:"processed" doc:"Items processed so far"`
	Total     int64 `json:"total" doc:"Total items tracked by this job (0 while unknown)"`
	Failed    int64 `json:"failed" doc:"Items that failed"`
	Skipped   int64 `json:"skipped" doc:"Items skipped"`
	Missing   int64 `json:"missing" doc:"Items found missing"`
	Errors    int64 `json:"errors" doc:"Errors encountered"`
	Updated   int64 `json:"updated" doc:"Items updated"`
}

type jobFailureDTO struct {
	ID    string `json:"id" doc:"Archive public ID"`
	Title string `json:"title" doc:"Archive title"`
	Path  string `json:"path" doc:"Archive path"`
	Page  int    `json:"page" doc:"Page number concerned (1-based)"`
	Error string `json:"error" doc:"Failure detail"`
}

type jobDTO struct {
	ID        int64           `json:"id" doc:"Job identifier"`
	Task      string          `json:"task" doc:"Job kind" enum:"libraryScan,reapplyPathRules,regenThumbs,pageThumbs"`
	State     string          `json:"state" doc:"Job state" enum:"inactive,active,finished,failed,cancelled"`
	Phase     string          `json:"phase" doc:"Current phase (empty when not reported)" enum:"walking,scanning,processing,finalizing,"`
	Progress  jobProgressDTO  `json:"progress" doc:"Progress counters"`
	Failures  []jobFailureDTO `json:"failures" nullable:"false" doc:"Per-item failure details (may be truncated)"`
	Error     string          `json:"error,omitempty" doc:"Error detail when the job failed"`
	Force     bool            `json:"force,omitempty" doc:"Whether a thumbnail regeneration job forces rebuilding all covers"`
	CreatedAt int64           `json:"createdAt" doc:"Creation timestamp in Unix seconds"`
	UpdatedAt int64           `json:"updatedAt" doc:"Last update timestamp in Unix seconds"`
}

func noteString(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}

func parseJobFailures(raw any) []jobFailureDTO {
	items, ok := raw.([]any)
	if !ok || len(items) == 0 {
		return []jobFailureDTO{}
	}
	out := make([]jobFailureDTO, 0, len(items))
	for _, entry := range items {
		m, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		out = append(out, jobFailureDTO{
			ID:    noteString(m, "id"),
			Title: noteString(m, "title"),
			Path:  noteString(m, "path"),
			Page:  int(noteInt64(m, "page")),
			Error: noteString(m, "error"),
		})
	}
	return out
}

func noteInt64(notes map[string]any, key string) int64 {
	switch v := notes[key].(type) {
	case float64:
		return int64(v)
	case int64:
		return v
	case int:
		return int64(v)
	case json.Number:
		n, _ := v.Int64()
		return n
	default:
		return 0
	}
}

func toJobDTO(j model.JobStatus) jobDTO {
	task := j.Task
	switch j.Task {
	case "library_scan":
		task = "libraryScan"
	case "reapply_path_rules":
		task = "reapplyPathRules"
	case "regen_thumbs":
		task = "regenThumbs"
	case "page_thumbs":
		task = "pageThumbs"
	}
	phase := ""
	force := false
	var progress jobProgressDTO
	failures := []jobFailureDTO{}
	if j.Notes != nil {
		if s, ok := j.Notes["phase"].(string); ok {
			phase = s
		}
		if b, ok := j.Notes["force"].(bool); ok {
			force = b
		}
		progress = jobProgressDTO{
			Processed: noteInt64(j.Notes, "processed"),
			Total:     noteInt64(j.Notes, "total"),
			Failed:    noteInt64(j.Notes, "failed"),
			Skipped:   noteInt64(j.Notes, "skipped"),
			Missing:   noteInt64(j.Notes, "missing"),
			Errors:    noteInt64(j.Notes, "errors"),
			Updated:   noteInt64(j.Notes, "updated"),
		}
		if raw, ok := j.Notes["failures"]; ok && raw != nil {
			failures = parseJobFailures(raw)
		}
	}
	return jobDTO{
		ID: j.ID, Task: task, State: j.State, Phase: phase, Progress: progress,
		Failures: failures, Error: j.Error, Force: force, CreatedAt: j.CreatedAt, UpdatedAt: j.UpdatedAt,
	}
}
