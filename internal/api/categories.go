package api

import (
	"net/http"
	"strings"
)

type categoryUpsertRequest struct {
	Name   *string `json:"name"`
	Search *string `json:"search"`
	Pinned *bool   `json:"pinned"`
}

func parseCategoryUpsert(r *http.Request) (categoryUpsertRequest, error) {
	var req categoryUpsertRequest
	if isJSONRequest(r) {
		if err := decodeJSONBody(r, &req); err != nil {
			return req, err
		}
		return req, nil
	}
	if err := r.ParseForm(); err != nil {
		return req, err
	}
	if r.Form.Has("name") {
		v := r.Form.Get("name")
		req.Name = &v
	}
	if r.Form.Has("search") {
		v := r.Form.Get("search")
		req.Search = &v
	}
	if r.Form.Has("pinned") {
		v := strings.ToLower(strings.TrimSpace(r.Form.Get("pinned")))
		b := v == "1" || v == "true"
		req.Pinned = &b
	}
	return req, nil
}

func (s *Server) handleCategoriesList(w http.ResponseWriter, r *http.Request) {
	cats, err := s.store.ListCategories(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cats)
}

func (s *Server) handleCategoryCreate(w http.ResponseWriter, r *http.Request) {
	req, err := parseCategoryUpsert(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	name := ""
	if req.Name != nil {
		name = *req.Name
	}
	search := ""
	if req.Search != nil {
		search = *req.Search
	}
	pinned := false
	if req.Pinned != nil {
		pinned = *req.Pinned
	}
	catID, err := s.store.CreateCategory(r.Context(), "", name, search, pinned)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":   "create_category",
		"success":     1,
		"category_id": catID,
	})
}

func (s *Server) handleCategoryGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	cat, err := s.store.GetCategory(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cat)
}

func (s *Server) handleCategoryUpdate(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	req, err := parseCategoryUpsert(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.UpdateCategory(r.Context(), id, req.Name, req.Search, req.Pinned); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":   "update_category",
		"success":     1,
		"category_id": id,
	})
}

func (s *Server) handleCategoryDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.store.DeleteCategory(r.Context(), id); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "delete_category",
		"success":   1,
	})
}

func (s *Server) handleCategoryArchive(add bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		arc := r.PathValue("archive")
		var err error
		if add {
			err = s.store.AddArchiveToCategory(r.Context(), id, arc)
		} else {
			err = s.store.RemoveArchiveFromCategory(r.Context(), id, arc)
		}
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"operation": "update_category_archive",
			"success":   1,
		})
	}
}

func (s *Server) handleBookmarkLinkGet(w http.ResponseWriter, r *http.Request) {
	catID, err := s.store.GetBookmarkLink(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":   "get_bookmark_link",
		"success":     1,
		"category_id": catID,
	})
}

func (s *Server) handleBookmarkLinkUpdate(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.store.SetBookmarkLink(r.Context(), id); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":   "update_bookmark_link",
		"success":     1,
		"category_id": id,
	})
}

func (s *Server) handleBookmarkLinkClear(w http.ResponseWriter, r *http.Request) {
	if err := s.store.ClearBookmarkLink(r.Context()); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":   "clear_bookmark_link",
		"success":     1,
		"category_id": "",
	})
}
