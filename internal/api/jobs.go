package api

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
)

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
		"200":     {Description: "Job already running", Content: jobContent()},
		"202":     {Description: "Job started", Content: jobContent()},
		"default": problemDefaultResponse(),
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
	return jobLaunchOutput(jobID, already, func(id int64) (jobDTO, error) { return s.fetchJobDTO(ctx, id) })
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
		Items  []jobDTO `json:"items" nullable:"false" doc:"Jobs, newest first"`
		Total  int      `json:"total" doc:"Total number of retained jobs"`
		Offset int      `json:"offset" doc:"Offset that was applied"`
		Limit  int      `json:"limit" doc:"Page size that was applied"`
	}
}

func (s *Server) listJobs(ctx context.Context, in *jobsListInput) (*jobsListOutput, error) {
	page, totalJobs, err := s.store.ListJobsPage(ctx, in.Offset, in.Limit)
	if err != nil {
		return nil, storeProblem(err, "")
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
	if _, err := s.store.GetJob(ctx, in.JobID); err != nil {
		return nil, storeProblem(err, "job_not_found")
	}
	return nil, newProblem(http.StatusConflict, "job_not_running", "job is not running")
}

func (s *Server) registerJobs(api huma.API) {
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
}
