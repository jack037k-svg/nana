package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	"nana/internal/model"
	"nana/internal/store"
)

type tagListInput struct {
	MinCount int `query:"minCount" doc:"Minimum archive count for a tag to be included" default:"1" minimum:"1"`
}

type tagListOutput struct {
	Body []tagStatDTO
}

func (s *Server) listTags(ctx context.Context, in *tagListInput) (*tagListOutput, error) {
	stats, err := s.store.TagStats(ctx, in.MinCount)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &tagListOutput{}
	out.Body = make([]tagStatDTO, len(stats))
	for i, st := range stats {
		out.Body[i] = tagStatDTO{Namespace: st.Namespace, Text: st.Text, Count: st.Weight}
	}
	return out, nil
}

type tagPreviewsInput struct {
	Body struct {
		Tags  []string `json:"tags" doc:"Tags to preview (first 24 unique values are used)" minItems:"1" maxItems:"100"`
		Limit int      `json:"limit,omitempty" doc:"Archives per tag (values above 12 are treated as 12)" minimum:"0" maximum:"1000"`
	}
}

type tagPreviewEntryDTO struct {
	Archives []archiveDTO `json:"archives" doc:"Newest archives carrying the tag"`
	Total    int          `json:"total" doc:"Total archives carrying the tag"`
}

type tagPreviewsOutput struct {
	Body struct {
		Previews map[string]tagPreviewEntryDTO `json:"previews" doc:"Preview archives keyed by the requested tag string"`
	}
}

const (
	maxTagPreviewBatch = 24
	maxTagPreviewLimit = 12
)

func (s *Server) tagPreviews(ctx context.Context, in *tagPreviewsInput) (*tagPreviewsOutput, error) {
	limit := in.Body.Limit
	if limit <= 0 || limit > maxTagPreviewLimit {
		limit = maxTagPreviewLimit
	}
	previews := make(map[string]tagPreviewEntryDTO, min(len(in.Body.Tags), maxTagPreviewBatch))
	seen := make(map[string]struct{}, len(in.Body.Tags))
	count := 0
	for _, rawTag := range in.Body.Tags {
		trimmed := strings.TrimSpace(rawTag)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		count++
		if count > maxTagPreviewBatch {
			break
		}
		res, err := s.store.Search(ctx, store.SearchParams{
			Filter:         trimmed,
			Start:          0,
			Limit:          limit,
			SortBy:         "date_added",
			Order:          "desc",
			SkipTotalCount: true,
		})
		if err != nil {
			previews[trimmed] = tagPreviewEntryDTO{Archives: []archiveDTO{}, Total: 0}
			continue
		}
		// RecordsFiltered is unset when SkipTotalCount is used by older paths;
		// Search still computes it for non-empty results via the flat query.
		total := res.RecordsFiltered
		var archives []model.Archive = res.Data
		previews[trimmed] = tagPreviewEntryDTO{Archives: toArchiveDTOs(archives), Total: total}
	}
	out := &tagPreviewsOutput{}
	out.Body.Previews = previews
	return out, nil
}

func (s *Server) registerTags(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listTags",
		Method:      http.MethodGet,
		Path:        "/tags",
		Summary:     "List tags with archive counts",
		Tags:        []string{"Tags"},
		Description: "List tags with the number of archives carrying each tag.",
	}, s.listTags)

	huma.Register(api, huma.Operation{
		OperationID:  "getTagPreviews",
		Method:       http.MethodPost,
		Path:         "/tags/previews",
		Summary:      "Preview newest archives per tag (UI convenience endpoint)",
		Tags:         []string{"Tags"},
		Description:  "Return the newest archives for each requested tag (first 24 unique tags). Convenience endpoint for the UI.",
		MaxBodyBytes: 256 << 10,
	}, s.tagPreviews)
}
