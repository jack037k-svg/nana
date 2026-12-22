package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"
)

type missingListOutput struct {
	Body struct {
		Items []missingArchiveDTO `json:"items" nullable:"false" doc:"Archives whose files are missing"`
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

func (s *Server) registerMissing(api huma.API) {
	const jsonMax = 1 << 20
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
}
