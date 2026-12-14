package api

import (
	"net/http"
	"strings"

	"nana/internal/store"
)

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	start := queryInt(r, "start", 0)
	if start < 0 {
		start = 0
	}
	limit := queryInt(r, "length", 0)
	if limit < 0 {
		limit = 0
	}
	if limit > store.MaxSearchLimit {
		limit = store.MaxSearchLimit
	}
	params := store.SearchParams{
		CategoryID:    strings.TrimSpace(q.Get("category")),
		Filter:        strings.TrimSpace(q.Get("filter")),
		Start:         start,
		Limit:         limit,
		SortBy:        strings.TrimSpace(q.Get("sortby")),
		Order:         strings.TrimSpace(q.Get("order")),
		NewOnly:       queryBool(r, "newonly", false),
		UntaggedOnly:  queryBool(r, "untaggedonly", false),
		HideCompleted: queryBool(r, "hidecompleted", false),
		GroupByTanks:  queryBool(r, "groupby_tanks", true),
	}

	res, err := s.store.Search(r.Context(), params)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSearchRandom(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	params := store.SearchParams{
		CategoryID:    strings.TrimSpace(q.Get("category")),
		Filter:        strings.TrimSpace(q.Get("filter")),
		NewOnly:       queryBool(r, "newonly", false),
		UntaggedOnly:  queryBool(r, "untaggedonly", false),
		HideCompleted: queryBool(r, "hidecompleted", false),
		GroupByTanks:  queryBool(r, "groupby_tanks", true),
	}
	count := queryInt(r, "count", 10)
	if count <= 0 {
		count = 10
	}
	if count > store.MaxRandomCount {
		count = store.MaxRandomCount
	}
	res, err := s.store.SearchRandom(r.Context(), params, count)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleClearSearchCache(w http.ResponseWriter, r *http.Request) {
	s.store.ReleaseMemory(r.Context())
	if s.thumbs != nil {
		s.thumbs.ReleaseMemory()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "clear_cache",
		"success":   1,
	})
}
