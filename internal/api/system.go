package api

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request) {
	info, err := s.store.ServerInfo(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleScannerStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"is_alive": true,
		"scanning": s.scanner.IsRunning(),
		"success":  1,
	})
}

func (s *Server) handleLibraryScan(w http.ResponseWriter, r *http.Request) {
	jobID, err := s.scanner.QueueScan(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "library_scan",
		"success":   1,
		"job":       jobID,
	})
}

func (s *Server) handleLibraryReapplyRules(w http.ResponseWriter, r *http.Request) {
	jobID, err := s.scanner.QueueReapplyRules(r.Context())
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "reapply_path_rules",
		"success":   1,
		"job":       jobID,
	})
}

func (s *Server) handleRegenThumbs(w http.ResponseWriter, r *http.Request) {
	force := queryBool(r, "force", false)
	jobID, err := s.scanner.QueueRegenThumbs(r.Context(), force)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "regen_thumbs",
		"success":   1,
		"job":       jobID,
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

// handleSystemBackup produces a consistent online SQLite backup via VACUUM INTO
// and streams it directly as a downloadable .db file.
func (s *Server) handleSystemBackup(w http.ResponseWriter, r *http.Request) {
	tmpDir, err := os.MkdirTemp("", "nana-backup-*")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to create backup temp dir")
		return
	}
	defer os.RemoveAll(tmpDir)
	tmpPath := filepath.Join(tmpDir, "backup.db")

	if err := s.store.BackupTo(r.Context(), tmpPath); err != nil {
		writeError(w, http.StatusInternalServerError, "backup failed: "+err.Error())
		return
	}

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
