package api

import (
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request) {
	info, err := s.lib.ServerInfo(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleLibraryScan(w http.ResponseWriter, r *http.Request) {
	jobID, alreadyRunning, err := s.lib.QueueScan(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":       "library_scan",
		"success":         1,
		"job":             jobID,
		"already_running": alreadyRunning,
	})
}

func (s *Server) handleLibraryReapplyRules(w http.ResponseWriter, r *http.Request) {
	jobID, alreadyRunning, err := s.lib.QueueReapplyRules(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":       "reapply_path_rules",
		"success":         1,
		"job":             jobID,
		"already_running": alreadyRunning,
	})
}

func (s *Server) handleRegenThumbs(w http.ResponseWriter, r *http.Request) {
	force := queryBool(r, "force", false)
	jobID, alreadyRunning, err := s.lib.QueueRegenThumbs(r.Context(), force)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation":       "regen_thumbs",
		"success":         1,
		"job":             jobID,
		"already_running": alreadyRunning,
	})
}

func (s *Server) handleJobsList(w http.ResponseWriter, r *http.Request) {
	limit := queryInt(r, "limit", 20)
	jobsList, err := s.store.ListJobs(r.Context(), limit)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"jobs":    jobsList,
		"success": 1,
	})
}

func (s *Server) handleJobStatus(w http.ResponseWriter, r *http.Request) {
	jobID, err := strconv.ParseInt(r.PathValue("jobid"), 10, 64)
	if err != nil || jobID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid job id")
		return
	}
	st, err := s.store.GetJob(r.Context(), jobID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleJobCancel(w http.ResponseWriter, r *http.Request) {
	jobID, err := strconv.ParseInt(r.PathValue("jobid"), 10, 64)
	if err != nil || jobID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid job id")
		return
	}
	if s.lib.CancelJob(jobID) {
		writeJSON(w, http.StatusOK, map[string]any{
			"operation":  "cancel_job",
			"job":        jobID,
			"cancelling": true,
			"success":    1,
		})
		return
	}
	st, err := s.store.GetJob(r.Context(), jobID)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusConflict, map[string]any{
		"error":   "job is not running",
		"state":   st.State,
		"success": 0,
	})
}

func (s *Server) handleSystemStatus(w http.ResponseWriter, r *http.Request) {
	st, err := s.lib.SystemStatus(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleSystemCacheClear(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Target string `json:"target"`
	}
	if err := decodeJSONBody(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := s.lib.ClearCache(r.Context(), body.Target)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleLibraryMissingList(w http.ResponseWriter, r *http.Request) {
	items, err := s.lib.ListMissing(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":   items,
		"total":   len(items),
		"success": 1,
	})
}

func (s *Server) handleLibraryMissingDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "missing archive id")
		return
	}
	purged, err := s.lib.PurgeMissingByIDs(r.Context(), []string{id})
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if purged == 0 {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "purge_missing",
		"purged":    purged,
		"success":   1,
	})
}

func (s *Server) handleLibraryMissingPurge(w http.ResponseWriter, r *http.Request) {
	var body struct {
		All bool     `json:"all"`
		IDs []string `json:"ids"`
	}
	if err := decodeJSONBody(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	var (
		purged int
		err    error
	)
	if body.All {
		purged, err = s.lib.PurgeAllMissing(r.Context())
	} else {
		if len(body.IDs) == 0 {
			writeError(w, http.StatusBadRequest, "ids or all=true is required")
			return
		}
		purged, err = s.lib.PurgeMissingByIDs(r.Context(), body.IDs)
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "purge_missing",
		"purged":    purged,
		"success":   1,
	})
}

// handleSystemBackup produces a consistent online SQLite backup via VACUUM INTO
// and streams it directly as a downloadable .db file.
func (s *Server) handleSystemBackup(w http.ResponseWriter, r *http.Request) {
	tmpDir, tmpPath, err := s.lib.CreateBackupTemp(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	defer os.RemoveAll(tmpDir)

	f, err := os.Open(tmpPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to open backup file")
		return
	}
	defer f.Close()

	st, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to stat backup file")
		return
	}

	filename := fmt.Sprintf("nana-backup-%s.db", time.Now().Format("20060102-150405"))
	w.Header().Set("Content-Type", "application/vnd.sqlite3")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.Header().Set("Cache-Control", cacheControlNoStore)
	http.ServeContent(w, r, filename, st.ModTime(), f)
}
