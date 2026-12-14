package api

import (
	"net/http"
	"sync"

	"nana/internal/archive"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
)

// Server wires HTTP routes for nana's standalone Go + SQLite backend.
type Server struct {
	store    *store.Store
	pool     *archive.Pool
	thumbs   *thumb.Manager
	scanner  *scanner.Scanner
	uploadMu sync.Mutex
}

// NewServer creates a new standalone API server.
func NewServer(st *store.Store, pool *archive.Pool, thumbs *thumb.Manager, sc *scanner.Scanner) *Server {
	return &Server{
		store:   st,
		pool:    pool,
		thumbs:  thumbs,
		scanner: sc,
	}
}

// Register attaches all /api/* routes to mux.
func (s *Server) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/info", s.handleInfo)

	// Search
	mux.HandleFunc("GET /api/search", s.handleSearch)
	mux.HandleFunc("GET /api/search/random", s.handleSearchRandom)
	mux.HandleFunc("DELETE /api/search/cache", s.handleClearSearchCache)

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
	mux.HandleFunc("GET /api/archives/{id}/categories", s.handleArchiveCategories)
	mux.HandleFunc("GET /api/archives/{id}/tankoubons", s.handleArchiveTankoubons)
	mux.HandleFunc("PUT /api/archives/{id}/toc", s.handleArchiveTocUpsert)
	mux.HandleFunc("DELETE /api/archives/{id}/toc", s.handleArchiveTocDelete)
	mux.HandleFunc("POST /api/archives/{id}/extract-metadata", s.handleArchiveExtractMetadata)

	// Categories & Bookmark Link
	mux.HandleFunc("GET /api/categories", s.handleCategoriesList)
	mux.HandleFunc("PUT /api/categories", s.handleCategoryCreate)
	mux.HandleFunc("GET /api/categories/bookmark_link", s.handleBookmarkLinkGet)
	mux.HandleFunc("DELETE /api/categories/bookmark_link", s.handleBookmarkLinkClear)
	mux.HandleFunc("PUT /api/categories/bookmark_link/{id}", s.handleBookmarkLinkUpdate)
	mux.HandleFunc("GET /api/categories/{id}", s.handleCategoryGet)
	mux.HandleFunc("PUT /api/categories/{id}", s.handleCategoryUpdate)
	mux.HandleFunc("DELETE /api/categories/{id}", s.handleCategoryDelete)
	mux.HandleFunc("PUT /api/categories/{id}/{archive}", s.handleCategoryArchive(true))
	mux.HandleFunc("DELETE /api/categories/{id}/{archive}", s.handleCategoryArchive(false))

	// Tankoubons
	mux.HandleFunc("GET /api/tankoubons", s.handleTankoubonsList)
	mux.HandleFunc("PUT /api/tankoubons", s.handleTankoubonCreate)
	mux.HandleFunc("GET /api/tankoubons/{id}", s.handleTankoubonGet)
	mux.HandleFunc("GET /api/tankoubons/{id}/full", s.handleTankoubonGetFull)
	mux.HandleFunc("PUT /api/tankoubons/{id}", s.handleTankoubonUpdate)
	mux.HandleFunc("DELETE /api/tankoubons/{id}", s.handleTankoubonDelete)
	mux.HandleFunc("PUT /api/tankoubons/{id}/{archive}", s.handleTankoubonArchive(true))
	mux.HandleFunc("DELETE /api/tankoubons/{id}/{archive}", s.handleTankoubonArchive(false))
	mux.HandleFunc("GET /api/tankoubons/{id}/thumbnail", s.handleTankoubonThumbnail)

	// Database & Tag Stats
	mux.HandleFunc("GET /api/database/stats", s.handleDatabaseStats)
	mux.HandleFunc("POST /api/tags/previews", s.handleTagPreviews)

	// Library Operations, Jobs & Backup (including legacy route aliases)
	mux.HandleFunc("POST /api/library/scan", s.handleLibraryScan)
	mux.HandleFunc("POST /api/library/reapply-rules", s.handleLibraryReapplyRules)
	mux.HandleFunc("GET /api/system/backup", s.handleSystemBackup)
	mux.HandleFunc("GET /api/jobs/{jobid}", s.handleJobStatus)

	mux.HandleFunc("GET /api/shinobu", s.handleScannerStatus)
	mux.HandleFunc("POST /api/shinobu/rescan", s.handleLibraryScan)
	mux.HandleFunc("POST /api/shinobu/restart", s.handleLibraryScan)
	mux.HandleFunc("POST /api/regen_thumbs", s.handleRegenThumbs)
	mux.HandleFunc("GET /api/minion/{jobid}", s.handleJobStatus)
	mux.HandleFunc("GET /api/minion/{jobid}/detail", s.handleJobStatus)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}
