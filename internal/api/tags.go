package api

import (
	"net/http"
	"strings"

	"nana/internal/model"
	"nana/internal/store"
)

type tagPreviewsRequest struct {
	Tags  []string `json:"tags"`
	Limit int      `json:"limit"`
}

type tagPreviewEntry struct {
	Archives []model.Archive `json:"archives"`
	Total    int             `json:"total"`
}

type tagPreviewsResponse struct {
	Previews map[string]tagPreviewEntry `json:"previews"`
}

const (
	maxTagPreviewBatch = 24
	maxTagPreviewLimit = 12
)

func (s *Server) handleDatabaseStats(w http.ResponseWriter, r *http.Request) {
	minWeight := queryInt(r, "minweight", 1)
	stats, err := s.store.TagStats(r.Context(), minWeight)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

// handleTagPreviews queries SQLite directly for up to `limit` newest works per requested tag.
func (s *Server) handleTagPreviews(w http.ResponseWriter, r *http.Request) {
	var req tagPreviewsRequest
	if err := decodeJSONBody(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	limit := req.Limit
	if limit <= 0 || limit > maxTagPreviewLimit {
		limit = maxTagPreviewLimit
	}

	previews := make(map[string]tagPreviewEntry, min(len(req.Tags), maxTagPreviewBatch))
	seen := make(map[string]struct{}, len(req.Tags))
	count := 0

	for _, rawTag := range req.Tags {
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

		res, err := s.store.Search(r.Context(), store.SearchParams{
			Filter:         trimmed,
			Start:          0,
			Limit:          limit,
			SortBy:         "date_added",
			Order:          "desc",
			GroupByTanks:   false,
			SkipTotalCount: true,
		})
		if err != nil {
			previews[trimmed] = tagPreviewEntry{Archives: []model.Archive{}, Total: 0}
			continue
		}
		previews[trimmed] = tagPreviewEntry{
			Archives: res.Data,
			Total:    res.RecordsFiltered,
		}
	}

	writeJSON(w, http.StatusOK, tagPreviewsResponse{Previews: previews})
}
