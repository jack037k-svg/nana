package api

import (
	"net/http"

	"nana/internal/archive"
	"nana/internal/library"
	"nana/internal/store"
	"nana/internal/thumb"
)

// Server wires HTTP routes for nana's standalone Go + SQLite backend.
type Server struct {
	store  *store.Store
	pool   *archive.Pool
	thumbs *thumb.Manager
	lib    *library.Service
}

// NewServer creates a new standalone API server.
func NewServer(st *store.Store, pool *archive.Pool, thumbs *thumb.Manager, lib *library.Service) *Server {
	return &Server{
		store:  st,
		pool:   pool,
		thumbs: thumbs,
		lib:    lib,
	}
}

// Register attaches all /api/* routes to mux.
func (s *Server) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/info", s.handleInfo)

	// Search
	mux.HandleFunc("GET /api/search", s.handleSearch)
	mux.HandleFunc("GET /api/search/random", s.handleSearchRandom)

	// Archives
	mux.HandleFunc("PUT /api/archives/upload", s.handleArchiveUpload)
	mux.HandleFunc("GET /api/archives/{id}", s.handleArchiveGet)
	mux.HandleFunc("PUT /api/archives/{id}", s.handleArchiveUpdate)
	mux.HandleFunc("DELETE /api/archives/{id}", s.handleArchiveDelete)
	mux.HandleFunc("GET /api/archives/{id}/files", s.handleArchiveFiles)
	mux.HandleFunc("POST /api/archives/{id}/files/thumbnails", s.handleArchivePageThumbnails)
	mux.HandleFunc("GET /api/archives/{id}/page", s.handleArchivePage)
	mux.HandleFunc("GET /api/archives/{id}/thumbnail", s.handleArchiveThumbnail)
	mux.HandleFunc("PUT /api/archives/{id}/thumbnail", s.handleArchiveUpdateThumbnail)
	mux.HandleFunc("GET /api/archives/{id}/download", s.handleArchiveDownload)
	mux.HandleFunc("PUT /api/archives/{id}/progress/{page}", s.handleArchiveProgress)
	mux.HandleFunc("PUT /api/archives/{id}/isnew", s.handleArchiveIsNew(true))
	mux.HandleFunc("DELETE /api/archives/{id}/isnew", s.handleArchiveIsNew(false))
	mux.HandleFunc("PUT /api/archives/{id}/favorite", s.handleArchiveFavorite(true))
	mux.HandleFunc("DELETE /api/archives/{id}/favorite", s.handleArchiveFavorite(false))
	mux.HandleFunc("PUT /api/archives/{id}/toc", s.handleArchiveTocUpsert)
	mux.HandleFunc("DELETE /api/archives/{id}/toc", s.handleArchiveTocDelete)
	mux.HandleFunc("POST /api/archives/{id}/extract-metadata", s.handleArchiveExtractMetadata)

	// Database & Tag Stats
	mux.HandleFunc("GET /api/database/stats", s.handleDatabaseStats)
	mux.HandleFunc("POST /api/tags/previews", s.handleTagPreviews)

	// Library Operations, Jobs, System Status & Backup
	mux.HandleFunc("POST /api/library/scan", s.handleLibraryScan)
	mux.HandleFunc("POST /api/library/reapply-rules", s.handleLibraryReapplyRules)
	mux.HandleFunc("POST /api/library/regen-thumbs", s.handleRegenThumbs)
	mux.HandleFunc("GET /api/library/missing", s.handleLibraryMissingList)
	mux.HandleFunc("DELETE /api/library/missing/{id}", s.handleLibraryMissingDelete)
	mux.HandleFunc("POST /api/library/missing/purge", s.handleLibraryMissingPurge)
	mux.HandleFunc("GET /api/system/status", s.handleSystemStatus)
	mux.HandleFunc("POST /api/system/cache/clear", s.handleSystemCacheClear)
	mux.HandleFunc("GET /api/system/backup", s.handleSystemBackup)
	mux.HandleFunc("GET /api/jobs", s.handleJobsList)
	mux.HandleFunc("GET /api/jobs/{jobid}", s.handleJobStatus)
	mux.HandleFunc("POST /api/jobs/{jobid}/cancel", s.handleJobCancel)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}
