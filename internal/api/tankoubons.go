package api

import (
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"nana/internal/thumb"
)

func (s *Server) handleTankoubonsList(w http.ResponseWriter, r *http.Request) {
	page := queryInt(r, "page", 0)
	res, err := s.store.ListTankoubons(r.Context(), page)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleTankoubonCreate(w http.ResponseWriter, r *http.Request) {
	var name, tankID, summary, tags string
	if isJSONRequest(r) {
		var req struct {
			Name    string `json:"name"`
			TankID  string `json:"tankid"`
			Summary string `json:"summary"`
			Tags    string `json:"tags"`
		}
		if err := decodeJSONBody(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		name = req.Name
		tankID = req.TankID
		summary = req.Summary
		tags = req.Tags
	} else {
		if err := r.ParseForm(); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		name = r.Form.Get("name")
		tankID = r.Form.Get("tankid")
		summary = r.Form.Get("summary")
		tags = r.Form.Get("tags")
	}

	createdID, err := s.store.CreateTankoubon(r.Context(), strings.TrimSpace(tankID), name, summary, tags)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":    "create_tankoubon",
		"success":      1,
		"tankoubon_id": createdID,
	})
}

func (s *Server) handleTankoubonGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	tank, err := s.store.GetTankoubon(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, tank)
}

func (s *Server) handleTankoubonGetFull(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	page := queryInt(r, "page", 0)
	full, err := s.store.GetTankoubonFull(r.Context(), id, page)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, full)
}

func (s *Server) handleTankoubonUpdate(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		Metadata *struct {
			Name     *string   `json:"name"`
			Summary  *string   `json:"summary"`
			Tags     *string   `json:"tags"`
			Archives *[]string `json:"archives"`
		} `json:"metadata"`
		Name     *string   `json:"name"`
		Summary  *string   `json:"summary"`
		Tags     *string   `json:"tags"`
		Archives *[]string `json:"archives"`
	}
	if err := decodeJSONBody(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	name, summary, tags, archives := req.Name, req.Summary, req.Tags, req.Archives
	if req.Metadata != nil {
		if req.Metadata.Name != nil {
			name = req.Metadata.Name
		}
		if req.Metadata.Summary != nil {
			summary = req.Metadata.Summary
		}
		if req.Metadata.Tags != nil {
			tags = req.Metadata.Tags
		}
		if req.Metadata.Archives != nil {
			archives = req.Metadata.Archives
		}
	}
	if err := s.store.UpdateTankoubon(r.Context(), id, name, summary, tags, archives); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":    "update_tankoubon",
		"success":      1,
		"tankoubon_id": id,
	})
}

func (s *Server) handleTankoubonDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.store.DeleteTankoubon(r.Context(), id); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "delete_tankoubon",
		"success":   1,
	})
}

func (s *Server) handleTankoubonArchive(add bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		arc := r.PathValue("archive")
		var err error
		if add {
			err = s.store.AddArchiveToTankoubon(r.Context(), id, arc)
		} else {
			err = s.store.RemoveArchiveFromTankoubon(r.Context(), id, arc)
		}
		if err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"operation": "update_tankoubon_archive",
			"success":   1,
		})
	}
}

func (s *Server) handleTankoubonThumbnail(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	tank, err := s.store.GetTankoubon(r.Context(), id)
	if err != nil || len(tank.Archives) == 0 {
		w.Header().Set("Cache-Control", cacheControlNoStore)
		http.NotFound(w, r)
		return
	}
	rec, err := s.store.GetArchiveRecord(r.Context(), tank.Archives[0])
	if err != nil {
		w.Header().Set("Cache-Control", cacheControlNoStore)
		http.NotFound(w, r)
		return
	}
	abs, err := s.scanner.AbsPath(rec.RelPath)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	coverPage := rec.ThumbPage
	if coverPage < 1 {
		coverPage = 1
	}
	thumbPath, hash, err := s.thumbs.EnsureCover(r.Context(), rec.PublicID, abs, coverPage, false, false)
	if errors.Is(err, thumb.ErrUnsupportedFormat) {
		s.serveRawPageFallback(w, abs, coverPage)
		return
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}
	etag := hash
	if etag == "" {
		etag = rec.ThumbHash
	}
	if etag == "" {
		etag = fmt.Sprintf("%s-c%d", hex.EncodeToString(rec.Fingerprint), coverPage)
	}
	serveThumbFile(w, r, thumbPath, etag, cacheControlThumbnail)
}
