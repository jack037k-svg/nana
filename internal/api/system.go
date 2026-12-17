package api

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
)

// ---------- health & server info ----------

type healthOutput struct {
	Body struct {
		Status string `json:"status" doc:"Service health" example:"ok"`
	}
}

func (s *Server) getHealth(ctx context.Context, in *struct{}) (*healthOutput, error) {
	out := &healthOutput{}
	out.Body.Status = "ok"
	return out, nil
}

type serverInfoOutput struct {
	Body serverInfoDTO
}

func (s *Server) getServerInfo(ctx context.Context, in *struct{}) (*serverInfoOutput, error) {
	info, err := s.lib.ServerInfo(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return &serverInfoOutput{Body: toServerInfoDTO(info)}, nil
}

func (s *Server) registerHealth(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "getHealth", Method: http.MethodGet, Path: "/health",
		Summary: "Service health check", Tags: []string{"System"},
		Description: "Service health check. Returns status ok when the server is accepting requests.",
	}, s.getHealth)

	huma.Register(api, huma.Operation{
		OperationID: "getServerInfo", Method: http.MethodGet, Path: "/server-info",
		Summary: "Server information and library counters", Tags: []string{"System"},
		Description: "Server information and library counters, including the default archive page size.",
	}, s.getServerInfo)
}

// ---------- jobs ----------

type jobOutput struct {
	Status int `json:"-"`
	Body   jobDTO
}

// jobLaunchResponses documents the dual success statuses of job-launch
// operations: 202 when a new job was started, 200 when returning the
// already-running job. A fresh map is built per call because Huma mutates
// operation response entries during registration.
func jobLaunchResponses() map[string]*huma.Response {
	jobContent := func() map[string]*huma.MediaType {
		return map[string]*huma.MediaType{
			"application/json": {Schema: &huma.Schema{Ref: "#/components/schemas/JobDTO"}},
		}
	}
	return map[string]*huma.Response{
		"200": {Description: "Job already running", Content: jobContent()},
		"202": {Description: "Job started", Content: jobContent()},
		"default": {Description: "Error", Content: map[string]*huma.MediaType{
			"application/problem+json": {Schema: &huma.Schema{Ref: "#/components/schemas/Problem"}},
		}},
	}
}

func jobLaunchOutput(jobID int64, already bool, fetch func(int64) (jobDTO, error)) (*jobOutput, error) {
	dto, err := fetch(jobID)
	if err != nil {
		return nil, err
	}
	status := http.StatusAccepted
	if already {
		status = http.StatusOK
	}
	return &jobOutput{Status: status, Body: dto}, nil
}

func (s *Server) fetchJobDTO(ctx context.Context, jobID int64) (jobDTO, error) {
	st, err := s.store.GetJob(ctx, jobID)
	if err != nil {
		return jobDTO{}, storeProblem(err, "job_not_found")
	}
	return toJobDTO(st), nil
}

type launchScanOutput = jobOutput

func (s *Server) launchScan(ctx context.Context, in *struct{}) (*launchScanOutput, error) {
	jobID, already, err := s.lib.QueueScan(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out, err := jobLaunchOutput(jobID, already, func(id int64) (jobDTO, error) { return s.fetchJobDTO(ctx, id) })
	if err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Server) launchReapplyRules(ctx context.Context, in *struct{}) (*jobOutput, error) {
	jobID, already, err := s.lib.QueueReapplyRules(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return jobLaunchOutput(jobID, already, func(id int64) (jobDTO, error) { return s.fetchJobDTO(ctx, id) })
}

type regenThumbsInput struct {
	Force bool `query:"force" doc:"Regenerate all covers, not only missing ones"`
}

func (s *Server) launchRegenThumbs(ctx context.Context, in *regenThumbsInput) (*jobOutput, error) {
	jobID, already, err := s.lib.QueueRegenThumbs(ctx, in.Force)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return jobLaunchOutput(jobID, already, func(id int64) (jobDTO, error) { return s.fetchJobDTO(ctx, id) })
}

type jobsListInput struct {
	Offset int `query:"offset" doc:"Pagination offset (0-based)" default:"0" minimum:"0"`
	Limit  int `query:"limit" doc:"Maximum jobs to return" default:"20" minimum:"1" maximum:"100"`
}

type jobsListOutput struct {
	Body struct {
		Items  []jobDTO `json:"items" doc:"Jobs, newest first"`
		Total  int      `json:"total" doc:"Total number of retained jobs"`
		Offset int      `json:"offset" doc:"Offset that was applied"`
		Limit  int      `json:"limit" doc:"Page size that was applied"`
	}
}

func (s *Server) listJobs(ctx context.Context, in *jobsListInput) (*jobsListOutput, error) {
	// Store lists newest-first with a limit; offset is applied over a bounded window.
	// Fetch offset+limit rows (capped by store history) then slice.
	want := in.Offset + in.Limit
	jobs, err := s.store.ListJobs(ctx, want)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	totalJobs, err := s.store.CountJobs(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	page := jobs
	if in.Offset > 0 {
		if in.Offset >= len(jobs) {
			page = nil
		} else {
			page = jobs[in.Offset:]
		}
	}
	if len(page) > in.Limit {
		page = page[:in.Limit]
	}
	out := &jobsListOutput{}
	out.Body.Items = make([]jobDTO, len(page))
	for i, j := range page {
		out.Body.Items[i] = toJobDTO(j)
	}
	out.Body.Total = totalJobs
	out.Body.Offset = in.Offset
	out.Body.Limit = in.Limit
	return out, nil
}

type jobIDInput struct {
	JobID int64 `path:"jobId" doc:"Job identifier" minimum:"1"`
}

func (s *Server) getJob(ctx context.Context, in *jobIDInput) (*jobOutput, error) {
	dto, err := s.fetchJobDTO(ctx, in.JobID)
	if err != nil {
		return nil, err
	}
	return &jobOutput{Status: http.StatusOK, Body: dto}, nil
}

func (s *Server) cancelJob(ctx context.Context, in *jobIDInput) (*jobOutput, error) {
	if s.lib.CancelJob(in.JobID) {
		dto, err := s.fetchJobDTO(ctx, in.JobID)
		if err != nil {
			return nil, err
		}
		return &jobOutput{Status: http.StatusOK, Body: dto}, nil
	}
	st, err := s.store.GetJob(ctx, in.JobID)
	if err != nil {
		return nil, storeProblem(err, "job_not_found")
	}
	_ = st
	return nil, newProblem(http.StatusConflict, "job_not_running", "job is not running")
}

// ---------- missing archives ----------

type missingListOutput struct {
	Body struct {
		Items []missingArchiveDTO `json:"items" doc:"Archives whose files are missing"`
		Total int                 `json:"total" doc:"Number of missing archives"`
	}
}

// missingArchiveDTO is defined here to keep model.MissingArchive field docs in the API layer.
type missingArchiveDTO struct {
	ID           string `json:"id" doc:"Archive public ID"`
	Title        string `json:"title" doc:"Archive title"`
	RelPath      string `json:"relPath" doc:"Path relative to the content root"`
	FileSize     int64  `json:"fileSize" doc:"File size in bytes"`
	PageCount    int64  `json:"pageCount" doc:"Number of image pages"`
	MissingSince int64  `json:"missingSince" doc:"Timestamp in Unix seconds when the file was found missing"`
	AutoPurgeAt  int64  `json:"autoPurgeAt" doc:"Timestamp in Unix seconds when automatic purge is due (0 when not scheduled)"`
}

func (s *Server) listMissing(ctx context.Context, in *struct{}) (*missingListOutput, error) {
	items, err := s.lib.ListMissing(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &missingListOutput{}
	out.Body.Items = make([]missingArchiveDTO, len(items))
	for i, m := range items {
		out.Body.Items[i] = missingArchiveDTO{
			ID: m.ID, Title: m.Title, RelPath: m.RelPath, FileSize: m.FileSize,
			PageCount: m.PageCount, MissingSince: m.MissingSince, AutoPurgeAt: m.AutoPurgeAt,
		}
	}
	out.Body.Total = len(items)
	return out, nil
}

type missingIDInput struct {
	ID string `path:"id" doc:"Archive public ID" minLength:"1"`
}

func (s *Server) deleteMissing(ctx context.Context, in *missingIDInput) (*noContentOutput, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" {
		return nil, validationProblem("missing archive id")
	}
	purged, err := s.lib.PurgeMissingByIDs(ctx, []string{id})
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	if purged == 0 {
		return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive not found")
	}
	return &noContentOutput{Status: http.StatusNoContent}, nil
}

type purgeMissingInput struct {
	Body *struct {
		All bool     `json:"all,omitempty" doc:"Purge all missing archives"`
		IDs []string `json:"ids,omitempty" doc:"Archive public IDs to purge" maxItems:"500"`
	}
}

type purgeMissingOutput struct {
	Body struct {
		Purged int `json:"purged" doc:"Number of archives purged"`
	}
}

func (s *Server) purgeMissing(ctx context.Context, in *purgeMissingInput) (*purgeMissingOutput, error) {
	var purged int
	var err error
	if in.Body != nil && in.Body.All {
		purged, err = s.lib.PurgeAllMissing(ctx)
	} else {
		var ids []string
		if in.Body != nil {
			ids = in.Body.IDs
		}
		if len(ids) == 0 {
			return nil, validationProblem("ids or all=true is required")
		}
		purged, err = s.lib.PurgeMissingByIDs(ctx, ids)
	}
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &purgeMissingOutput{}
	out.Body.Purged = purged
	return out, nil
}

// ---------- system status & cache ----------

type systemStatusOutput struct {
	Body systemStatusDTO
}

func (s *Server) getSystemStatus(ctx context.Context, in *struct{}) (*systemStatusOutput, error) {
	st, err := s.lib.SystemStatus(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return &systemStatusOutput{Body: toSystemStatusDTO(st)}, nil
}

type cacheClearInput struct {
	Body struct {
		Target string `json:"target" doc:"Cache to clear" enum:"pageThumbs,orphanThumbs"`
	}
}

type cacheClearOutput struct {
	Body cacheClearResultDTO
}

func cacheTargetInternal(public string) string {
	switch public {
	case "pageThumbs":
		return "page_thumbs"
	case "orphanThumbs":
		return "orphan_thumbs"
	default:
		return public
	}
}

func (s *Server) clearSystemCache(ctx context.Context, in *cacheClearInput) (*cacheClearOutput, error) {
	res, err := s.lib.ClearCache(ctx, cacheTargetInternal(in.Body.Target))
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &cacheClearOutput{}
	out.Body.Target = in.Body.Target
	out.Body.RemovedFiles = res.RemovedFiles
	out.Body.FreedBytes = res.FreedBytes
	out.Body.Success = res.Success
	return out, nil
}

// ---------- backup ----------

func (s *Server) downloadBackup(ctx context.Context, in *struct{}) (*huma.StreamResponse, error) {
	tmpDir, tmpPath, err := s.lib.CreateBackupTemp(ctx)
	if err != nil {
		return nil, serverProblem(err)
	}
	f, err := os.Open(tmpPath)
	if err != nil {
		_ = os.RemoveAll(tmpDir)
		return nil, serverProblem(err)
	}
	st, err := f.Stat()
	if err != nil {
		_ = f.Close()
		_ = os.RemoveAll(tmpDir)
		return nil, serverProblem(err)
	}
	filename := fmt.Sprintf("nana-backup-%s.db", time.Now().Format("20060102-150405"))
	return &huma.StreamResponse{Body: func(hctx huma.Context) {
		defer f.Close()
		defer os.RemoveAll(tmpDir)
		_, w := humago.Unwrap(hctx)
		w.Header().Set("Content-Type", "application/vnd.sqlite3")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
		w.Header().Set("Cache-Control", cacheControlNoStore)
		http.ServeContent(w, mustRequest(hctx), filename, st.ModTime(), f)
	}}, nil
}

func (s *Server) registerSystem(api huma.API) {
	const jsonMax = 1 << 20
	huma.Register(api, huma.Operation{
		OperationID: "launchLibraryScan", Method: http.MethodPost, Path: "/library/scan",
		Summary: "Start a differential library scan", Tags: []string{"Library"},
		Description:   "Start a differential library scan. Returns 202 when a new job was started, or 200 with the already-running job.",
		DefaultStatus: http.StatusAccepted,
		Responses:     jobLaunchResponses(),
	}, s.launchScan)

	huma.Register(api, huma.Operation{
		OperationID: "launchReapplyPathRules", Method: http.MethodPost, Path: "/library/reapply-rules",
		Summary: "Start re-applying path metadata rules to all archives", Tags: []string{"Library"},
		Description:   "Start re-applying path metadata rules to all archives. Returns 202 when a new job was started, or 200 with the already-running job.",
		DefaultStatus: http.StatusAccepted,
		Responses:     jobLaunchResponses(),
	}, s.launchReapplyRules)

	huma.Register(api, huma.Operation{
		OperationID: "launchRegenThumbs", Method: http.MethodPost, Path: "/library/regen-thumbs",
		Summary: "Start regenerating cover thumbnails", Tags: []string{"Library"},
		Description:   "Start regenerating cover thumbnails (only missing covers unless force is set). Returns 202 when a new job was started, or 200 with the already-running job.",
		DefaultStatus: http.StatusAccepted,
		Responses:     jobLaunchResponses(),
	}, s.launchRegenThumbs)

	huma.Register(api, huma.Operation{
		OperationID: "listJobs", Method: http.MethodGet, Path: "/jobs",
		Summary: "List recent jobs", Tags: []string{"Jobs"},
		Description: "List recent jobs, newest first, with offset-based pagination over the retained job history.",
	}, s.listJobs)

	huma.Register(api, huma.Operation{
		OperationID: "getJob", Method: http.MethodGet, Path: "/jobs/{jobId}",
		Summary: "Get a job by ID", Tags: []string{"Jobs"},
		Description: "Get a job by ID, including its progress counters and per-item failures.",
	}, s.getJob)

	huma.Register(api, huma.Operation{
		OperationID: "cancelJob", Method: http.MethodPost, Path: "/jobs/{jobId}/cancel",
		Summary: "Cancel a running job", Tags: []string{"Jobs"},
		Description: "Cancel a running job. Returns 409 with code job_not_running when the job is not running.",
	}, s.cancelJob)

	huma.Register(api, huma.Operation{
		OperationID: "listMissingArchives", Method: http.MethodGet, Path: "/missing-archives",
		Summary: "List archives whose files are missing", Tags: []string{"Library"},
		Description: "List archives whose files are currently missing from disk, awaiting purge.",
	}, s.listMissing)

	huma.Register(api, huma.Operation{
		OperationID: "deleteMissingArchive", Method: http.MethodDelete, Path: "/missing-archives/{id}",
		Summary: "Purge one missing archive", Tags: []string{"Library"},
		Description: "Purge a single missing archive record. Returns 404 when no missing archive matches.",
	}, s.deleteMissing)

	huma.Register(api, huma.Operation{
		OperationID: "purgeMissingArchives", Method: http.MethodPost, Path: "/missing-archives/purge",
		Summary: "Purge missing archives by ID or all", Tags: []string{"Library"},
		Description:  "Purge missing archives by ID list, or all of them when all=true.",
		MaxBodyBytes: jsonMax,
	}, s.purgeMissing)

	huma.Register(api, huma.Operation{
		OperationID: "getSystemStatus", Method: http.MethodGet, Path: "/system/status",
		Summary: "Library health and storage status", Tags: []string{"System"},
		Description: "Library health and storage status, including database and thumbnail cache sizes.",
	}, s.getSystemStatus)

	huma.Register(api, huma.Operation{
		OperationID: "clearSystemCache", Method: http.MethodPost, Path: "/system/cache/clear",
		Summary: "Clear thumbnail caches", Tags: []string{"System"},
		Description:  "Clear a thumbnail cache (pageThumbs or orphanThumbs) and report files removed and bytes freed.",
		MaxBodyBytes: jsonMax,
	}, s.clearSystemCache)

	huma.Register(api, huma.Operation{
		OperationID: "downloadBackup", Method: http.MethodGet, Path: "/system/backup",
		Summary: "Download a consistent SQLite database backup", Tags: []string{"System"},
		Description: "Download a consistent SQLite database backup produced via the online backup mechanism.",
		Responses:   binaryResponse("application/vnd.sqlite3", "SQLite backup file"),
	}, s.downloadBackup)
}
