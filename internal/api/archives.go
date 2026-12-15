package api

import (
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"nana/internal/archive"
	"nana/internal/library"
	"nana/internal/model"
	"nana/internal/store"
	"nana/internal/thumb"
)

type archiveUpdateRequest struct {
	Title   *string `json:"title"`
	Tags    *string `json:"tags"`
	Summary *string `json:"summary"`
}

func (s *Server) handleArchiveGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	arc, err := s.store.GetArchive(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, arc)
}

func (s *Server) handleArchiveUpdate(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req archiveUpdateRequest
	if isJSONRequest(r) {
		if err := decodeJSONBody(r, &req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	} else {
		q := r.URL.Query()
		if q.Has("title") {
			v := q.Get("title")
			req.Title = &v
		}
		if q.Has("tags") {
			v := q.Get("tags")
			req.Tags = &v
		}
		if q.Has("summary") {
			v := q.Get("summary")
			req.Summary = &v
		}
	}

	if err := s.store.UpdateArchiveMetadata(r.Context(), id, req.Title, req.Tags, req.Summary); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "update_archive",
		"success":   1,
		"id":        id,
	})
}

func (s *Server) handleArchiveDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.lib.DeleteArchive(r.Context(), id); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "delete_archive",
		"success":   1,
		"id":        id,
	})
}

func (s *Server) handleArchiveFiles(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rec, err := s.store.GetArchiveRecord(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if queryBool(r, "force", false) {
		s.pool.Invalidate(abs)
	}
	pageMetas, err := s.pool.ListPages(abs)
	if errors.Is(err, os.ErrNotExist) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to read archive pages: "+err.Error())
		return
	}
	if int64(len(pageMetas)) != rec.PageCount {
		_ = s.store.UpdatePageCount(r.Context(), id, int64(len(pageMetas)))
	}

	pages := make([]model.PageItem, len(pageMetas))
	for i, pm := range pageMetas {
		q := url.Values{}
		q.Set("path", pm.Path)
		pages[i] = model.PageItem{
			Index: pm.Index,
			Path:  pm.Path,
			URL:   fmt.Sprintf("/api/archives/%s/page?%s", url.PathEscape(id), q.Encode()),
		}
	}
	writeJSON(w, http.StatusOK, model.FilesResponse{
		Job:   0,
		Pages: pages,
	})
}

// handleArchivePageThumbnails acknowledges page thumbnail pre-warming requests.
// Because nana generates page thumbnails on demand with singleflight + LRU caching,
// no heavyweight queue job is required.
func (s *Server) handleArchivePageThumbnails(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "extract_thumbnails",
		"success":   1,
	})
}

func (s *Server) handleArchivePage(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	pagePath := r.URL.Query().Get("path")
	if pagePath == "" {
		writeError(w, http.StatusBadRequest, "missing page path")
		return
	}
	rec, err := s.store.GetArchiveRecord(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}

	etag := fmt.Sprintf(`"%s-%s"`, hex.EncodeToString(rec.Fingerprint), url.QueryEscape(pagePath))
	if matchesETag(r.Header.Get("If-None-Match"), etag) {
		w.Header().Set("ETag", etag)
		w.Header().Set("Cache-Control", cacheControlPage)
		w.WriteHeader(http.StatusNotModified)
		return
	}

	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	stream, err := s.pool.OpenPage(abs, pagePath)
	if errors.Is(err, archive.ErrPageNotFound) || errors.Is(err, os.ErrNotExist) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to open page: "+err.Error())
		return
	}
	defer stream.Close()

	w.Header().Set("ETag", etag)
	w.Header().Set("Content-Type", stream.ContentType)
	w.Header().Set("Cache-Control", cacheControlPage)
	if stream.Size > 0 {
		w.Header().Set("Content-Length", strconv.FormatInt(stream.Size, 10))
	}
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, stream)
}

func (s *Server) handleArchiveThumbnail(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rec, err := s.store.GetArchiveRecord(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	pageParam := queryInt(r, "page", 0)
	if pageParam > 0 {
		thumbPath, err := s.thumbs.EnsurePageThumb(r.Context(), rec.PublicID, abs, pageParam, false)
		if errors.Is(err, thumb.ErrUnsupportedFormat) {
			s.serveRawPageFallback(w, abs, pageParam)
			return
		}
		if err != nil {
			http.NotFound(w, r)
			return
		}
		etag := fmt.Sprintf("%s-p%d", hex.EncodeToString(rec.Fingerprint), pageParam)
		serveThumbFile(w, r, thumbPath, etag, cacheControlThumbnail)
		return
	}

	s.serveCoverThumb(w, r, rec, abs)
}

func (s *Server) serveCoverThumb(w http.ResponseWriter, r *http.Request, rec store.ArchiveRecord, abs string) {
	coverPage := rec.ThumbPage
	if coverPage < 1 {
		coverPage = 1
	}
	// Fast zero-I/O 304 when DB thumb_hash already matches client's ETag.
	if rec.ThumbHash != "" {
		quoted := `"` + rec.ThumbHash + `"`
		if matchesETag(r.Header.Get("If-None-Match"), quoted) {
			w.Header().Set("ETag", quoted)
			w.Header().Set("Cache-Control", cacheControlThumbnail)
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	thumbPath, hash, err := s.thumbs.EnsureCover(r.Context(), rec.PublicID, abs, coverPage, false)
	if errors.Is(err, thumb.ErrUnsupportedFormat) {
		s.serveRawPageFallback(w, abs, coverPage)
		return
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if hash != "" && hash != rec.ThumbHash {
		_ = s.store.UpdateThumbnailPage(r.Context(), rec.PublicID, coverPage, hash)
		rec.ThumbHash = hash
	}
	etag := rec.ThumbHash
	if etag == "" {
		etag = fmt.Sprintf("%s-c%d", hex.EncodeToString(rec.Fingerprint), coverPage)
	}
	serveThumbFile(w, r, thumbPath, etag, cacheControlThumbnail)
}

func (s *Server) serveRawPageFallback(w http.ResponseWriter, absCBZPath string, pageIndex int) {
	raw, meta, err := s.pool.ReadPageByIndex(absCBZPath, pageIndex, nil)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	ct := meta.ContentType
	if ct == "" {
		ct = http.DetectContentType(raw)
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", cacheControlThumbnail)
	w.Header().Set("Content-Length", strconv.Itoa(len(raw)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func (s *Server) handleArchiveUpdateThumbnail(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	page := queryInt(r, "page", 0)
	if page <= 0 && isJSONRequest(r) {
		var body struct {
			Page int `json:"page"`
		}
		if err := decodeJSONBody(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		page = body.Page
	}
	if page < 1 {
		writeError(w, http.StatusBadRequest, "page must be >= 1")
		return
	}

	rec, err := s.store.GetArchiveRecord(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	_, hash, err := s.thumbs.EnsureCover(r.Context(), rec.PublicID, abs, page, true)
	if err != nil && !errors.Is(err, thumb.ErrUnsupportedFormat) {
		writeError(w, http.StatusInternalServerError, "failed to generate thumbnail: "+err.Error())
		return
	}
	if err := s.store.UpdateThumbnailPage(r.Context(), rec.PublicID, page, hash); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "update_thumbnail",
		"success":   1,
		"page":      page,
	})
}

func (s *Server) handleArchiveDownload(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	rec, err := s.store.GetArchiveRecord(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	st, err := os.Stat(abs)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if st.IsDir() {
		pages, err := s.pool.ListPages(abs)
		if err != nil || len(pages) == 0 {
			http.NotFound(w, r)
			return
		}
		dlName := filepath.Base(abs) + ".cbz"
		w.Header().Set("Content-Type", "application/vnd.comicbook+zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, sanitizeHeaderFilename(dlName), url.PathEscape(dlName)))
		w.Header().Set("Cache-Control", cacheControlNoStore)
		w.WriteHeader(http.StatusOK)
		_ = archive.WriteFolderPagesAsCBZ(w, pages)
		return
	}

	f, err := os.Open(abs)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()

	dlName := filepath.Base(abs)
	w.Header().Set("Content-Type", "application/vnd.comicbook+zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, sanitizeHeaderFilename(dlName), url.PathEscape(dlName)))
	w.Header().Set("Cache-Control", cacheControlNoStore)
	http.ServeContent(w, r, dlName, st.ModTime(), f)
}

func (s *Server) handleArchiveProgress(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	page, err := strconv.ParseInt(r.PathValue("page"), 10, 64)
	if err != nil || page < 0 {
		writeError(w, http.StatusBadRequest, "invalid page")
		return
	}
	if err := s.store.UpdateProgress(r.Context(), id, page); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "update_progress",
		"success":   1,
		"id":        id,
		"page":      page,
	})
}

func (s *Server) handleArchiveIsNew(isNew bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if err := s.store.SetIsNew(r.Context(), id, isNew); err != nil {
			writeStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"operation": "set_isnew",
			"success":   1,
			"id":        id,
		})
	}
}

func (s *Server) handleArchiveCategories(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	cats, err := s.store.GetArchiveCategories(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"categories": cats,
		"success":    1,
	})
}

func (s *Server) handleArchiveTankoubons(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	tanks, err := s.store.GetArchiveTankoubons(r.Context(), id)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"tankoubons": tanks,
		"success":    1,
	})
}

func (s *Server) handleArchiveTocUpsert(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	page := queryInt(r, "page", 0)
	title := r.URL.Query().Get("title")
	if isJSONRequest(r) {
		var body struct {
			Page  int    `json:"page"`
			Title string `json:"title"`
		}
		if err := decodeJSONBody(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if body.Page > 0 {
			page = body.Page
		}
		if body.Title != "" {
			title = body.Title
		}
	}
	if page < 1 {
		writeError(w, http.StatusBadRequest, "page must be >= 1")
		return
	}
	if err := s.store.UpsertToc(r.Context(), id, page, title); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "add_toc",
		"success":   1,
	})
}

func (s *Server) handleArchiveTocDelete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	page := queryInt(r, "page", 0)
	if page < 1 && isJSONRequest(r) {
		var body struct {
			Page int `json:"page"`
		}
		if err := decodeJSONBody(r, &body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if body.Page > 0 {
			page = body.Page
		}
	}
	if page < 1 {
		writeError(w, http.StatusBadRequest, "page must be >= 1")
		return
	}
	if err := s.store.DeleteToc(r.Context(), id, page); err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "remove_toc",
		"success":   1,
	})
}

// handleArchiveExtractMetadata re-evaluates path metadata rules for one archive and returns a preview.
func (s *Server) handleArchiveExtractMetadata(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	preview, err := s.lib.ExtractArchiveMetadata(r.Context(), id, queryBool(r, "apply", false))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"operation": "extract_metadata",
		"success":   1,
		"data":      preview,
	})
}

// handleArchiveUpload streams multipart CBZ upload directly to disk without buffering in RAM,
// then delegates validation, commit, indexing, and optional metadata/category assignment to library.Service.
func (s *Server) handleArchiveUpload(w http.ResponseWriter, r *http.Request) {
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid multipart upload: "+err.Error())
		return
	}

	var (
		tmpFilePath string
		origName    string
		meta        library.UploadMetadata
	)
	defer func() {
		if tmpFilePath != "" {
			_ = os.Remove(tmpFilePath)
		}
	}()

	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, "upload interrupted: "+err.Error())
			return
		}
		fieldName := part.FormName()
		if fieldName == "file" {
			origName = filepath.Base(strings.TrimSpace(part.FileName()))
			if origName == "" || origName == "." {
				origName = "upload.cbz"
			}
			if !archive.IsSupportedArchiveExt(origName) {
				_ = part.Close()
				writeError(w, http.StatusBadRequest, "unsupported file type (only .cbz and .zip are supported)")
				return
			}
			if tmpFilePath != "" {
				_ = os.Remove(tmpFilePath)
				tmpFilePath = ""
			}
			tmp, err := s.lib.CreateUploadTempFile()
			if err != nil {
				_ = part.Close()
				writeError(w, http.StatusInternalServerError, "failed to create temp file")
				return
			}
			tmpFilePath = tmp.Name()
			if _, err := io.Copy(tmp, part); err != nil {
				_ = tmp.Close()
				_ = part.Close()
				writeError(w, http.StatusInternalServerError, "failed to write upload: "+err.Error())
				return
			}
			if err := tmp.Close(); err != nil {
				_ = part.Close()
				writeError(w, http.StatusInternalServerError, "failed to finalize upload file")
				return
			}
			_ = part.Close()
			continue
		}

		valBytes, _ := io.ReadAll(io.LimitReader(part, 1<<20))
		_ = part.Close()
		val := strings.TrimSpace(string(valBytes))
		switch fieldName {
		case "title":
			meta.Title = val
		case "tags":
			meta.Tags = val
		case "summary":
			meta.Summary = val
		case "category_id":
			meta.CategoryID = val
		}
	}

	if tmpFilePath == "" {
		writeError(w, http.StatusBadRequest, "missing file field")
		return
	}

	pubID, committed, err := s.lib.CommitUploadedFile(r.Context(), tmpFilePath, origName, meta)
	if committed {
		tmpFilePath = ""
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"operation":      "upload_archive",
		"success":        1,
		"id":             pubID,
		"successMessage": "Upload completed",
	})
}

func sanitizeHeaderFilename(name string) string {
	return strings.NewReplacer(`"`, `'`, "\r", "", "\n", "").Replace(name)
}
