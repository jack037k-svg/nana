package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"nana/internal/archive"
	"nana/internal/library"
	"nana/internal/model"
	"nana/internal/store"
	"nana/internal/thumb"
)

// ---------- shared output shapes ----------

type noContentOutput struct {
	Status int `json:"-"`
}

type archiveOutput struct {
	Body archiveDTO
}

// ---------- GET /archives/{id} ----------

type getArchiveInput struct {
	ID string `path:"id" doc:"Archive public ID" minLength:"1"`
}

func (s *Server) getArchive(ctx context.Context, in *getArchiveInput) (*archiveOutput, error) {
	arc, err := s.store.GetArchive(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	return &archiveOutput{Body: toArchiveDTO(arc)}, nil
}

// ---------- PATCH /archives/{id} ----------

type patchArchiveInput struct {
	ID   string `path:"id" doc:"Archive public ID" minLength:"1"`
	Body *patchArchiveBody
}

type patchArchiveBody struct {
	Title      *string  `json:"title,omitempty" doc:"New title (trimmed; empty values are ignored)" maxLength:"1000"`
	Summary    *string  `json:"summary,omitempty" doc:"New summary (empty string clears it)" maxLength:"10000"`
	Tags       []string `json:"tags,omitempty" doc:"Replacement visible tags as namespace:text strings; omit to leave tags unchanged" maxItems:"100"`
	IsNew      *bool    `json:"isNew,omitempty" doc:"Set the new flag"`
	IsFavorite *bool    `json:"isFavorite,omitempty" doc:"Set the favorite flag"`
	Progress   *int64   `json:"progress,omitempty" doc:"Reading progress page (0-based page number last read)" minimum:"0"`
}

func parseTagStrings(values []string) ([]model.Tag, error) {
	if values == nil {
		return nil, nil
	}
	out := make([]model.Tag, 0, len(values))
	for _, v := range values {
		if strings.Contains(v, ",") {
			return nil, validationProblem("tag entries must not contain commas; send one tag per array element")
		}
		tag, ok := model.ParseSingleTag(v)
		if !ok {
			return nil, validationProblem("invalid tag entry: " + v)
		}
		out = append(out, tag)
	}
	return out, nil
}

func (s *Server) patchArchive(ctx context.Context, in *patchArchiveInput) (*archiveOutput, error) {
	id := in.ID
	body := in.Body
	if body == nil {
		body = &patchArchiveBody{}
	}
	patch := store.ArchivePatch{
		Title:      body.Title,
		Summary:    body.Summary,
		Progress:   body.Progress,
		IsNew:      body.IsNew,
		IsFavorite: body.IsFavorite,
	}
	if body.Tags != nil {
		parsedTags, err := parseTagStrings(body.Tags)
		if err != nil {
			return nil, err
		}
		patch.Tags = parsedTags
		patch.HasTags = true
	}
	if err := s.store.PatchArchive(ctx, id, patch); err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}

	arc, err := s.store.GetArchive(ctx, id)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	return &archiveOutput{Body: toArchiveDTO(arc)}, nil
}

// ---------- DELETE /archives/{id} ----------

func (s *Server) deleteArchive(ctx context.Context, in *getArchiveInput) (*noContentOutput, error) {
	if err := s.lib.DeleteArchive(ctx, in.ID); err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	return &noContentOutput{Status: http.StatusNoContent}, nil
}

// ---------- POST /archives/batch-tags ----------

type batchTagUpdateItem struct {
	ID     string   `json:"id" doc:"Archive public ID" minLength:"1"`
	Add    []string `json:"add,omitempty" doc:"Tags to add (namespace:text)" maxItems:"100"`
	Remove []string `json:"remove,omitempty" doc:"Tags to remove (namespace:text)" maxItems:"100"`
}

type batchTagsInput struct {
	Body struct {
		Updates []batchTagUpdateItem `json:"updates" doc:"Per-archive tag deltas" minItems:"1" maxItems:"500"`
	}
}

type batchTagsOutput struct {
	Body struct {
		Updated int `json:"updated" doc:"Number of archives updated"`
	}
}

func (s *Server) batchTags(ctx context.Context, in *batchTagsInput) (*batchTagsOutput, error) {
	updates := make([]store.ArchiveTagDelta, 0, len(in.Body.Updates))
	seen := make(map[string]struct{}, len(in.Body.Updates))
	for _, item := range in.Body.Updates {
		if _, dup := seen[item.ID]; dup {
			return nil, validationProblem("duplicate archive id in updates: " + item.ID)
		}
		seen[item.ID] = struct{}{}
		if len(item.Add) == 0 && len(item.Remove) == 0 {
			return nil, validationProblem("each update requires at least one add or remove tag")
		}
		add, err := parseTagStrings(item.Add)
		if err != nil {
			return nil, err
		}
		remove, err := parseTagStrings(item.Remove)
		if err != nil {
			return nil, err
		}
		updates = append(updates, store.ArchiveTagDelta{PublicID: item.ID, Add: add, Remove: remove})
	}
	n, err := s.store.BatchUpdateArchiveTags(ctx, updates)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	out := &batchTagsOutput{}
	out.Body.Updated = n
	return out, nil
}

// ---------- POST /archives/{id}/tagger-tags ----------

type taggerTagsInput struct {
	ID   string `path:"id" doc:"Archive public ID" minLength:"1"`
	Body struct {
		Tags []string `json:"tags" doc:"Full desired tagger-owned tag set as namespace:text strings; an empty list removes all tagger tags" maxItems:"100"`
	}
}

type taggerTagsOutput struct {
	Body taggerReconcileDTO
}

func (s *Server) reconcileTaggerTags(ctx context.Context, in *taggerTagsInput) (*taggerTagsOutput, error) {
	parsedTags, err := parseTagStrings(in.Body.Tags)
	if err != nil {
		return nil, err
	}
	for _, t := range parsedTags {
		if strings.EqualFold(strings.TrimSpace(t.Namespace), "date_added") {
			return nil, validationProblem("tag namespace \"date_added\" is reserved")
		}
	}
	result, err := s.store.ReconcileTaggerTags(ctx, in.ID, parsedTags)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	out := &taggerTagsOutput{}
	out.Body = toTaggerReconcileDTO(in.ID, result)
	return out, nil
}

// ---------- POST /archives (upload, streaming) ----------

type uploadInput struct {
	Reader *multipart.Reader
}

func (u *uploadInput) Resolve(ctx huma.Context) []error {
	ct := ctx.Header("Content-Type")
	mt, params, err := mime.ParseMediaType(ct)
	if err != nil || mt != "multipart/form-data" {
		return []error{huma.Error415UnsupportedMediaType("expected multipart/form-data")}
	}
	boundary := params["boundary"]
	if boundary == "" {
		return []error{huma.Error400BadRequest("missing multipart boundary")}
	}
	u.Reader = multipart.NewReader(ctx.BodyReader(), boundary)
	return nil
}

type uploadOutput struct {
	Status int `json:"-"`
	Body   archiveDTO
}

func (s *Server) uploadArchive(ctx context.Context, in *uploadInput) (*uploadOutput, error) {
	var (
		tmpFilePath string
		origName    string
		title       string
		summary     string
		tagParts    []string
	)
	defer func() {
		if tmpFilePath != "" {
			_ = os.Remove(tmpFilePath)
		}
	}()

	for {
		part, err := in.Reader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, validationProblem("upload interrupted: " + err.Error())
		}
		fieldName := part.FormName()
		if fieldName == "file" {
			origName = filepath.Base(strings.TrimSpace(part.FileName()))
			if origName == "" || origName == "." {
				origName = "upload.cbz"
			}
			if !archive.IsSupportedArchiveExt(origName) {
				_ = part.Close()
				return nil, validationProblem("unsupported file type (only .cbz and .zip are supported)")
			}
			if tmpFilePath != "" {
				_ = os.Remove(tmpFilePath)
				tmpFilePath = ""
			}
			tmp, err := s.lib.CreateUploadTempFile()
			if err != nil {
				_ = part.Close()
				return nil, serverProblem(err)
			}
			tmpFilePath = tmp.Name()
			if _, err := io.Copy(tmp, part); err != nil {
				_ = tmp.Close()
				_ = part.Close()
				return nil, validationProblem("failed to write upload: " + err.Error())
			}
			if err := tmp.Close(); err != nil {
				_ = part.Close()
				return nil, serverProblem(err)
			}
			_ = part.Close()
			continue
		}

		valBytes, _ := io.ReadAll(io.LimitReader(part, 1<<20))
		_ = part.Close()
		val := strings.TrimSpace(string(valBytes))
		switch fieldName {
		case "title":
			title = val
		case "tags":
			if val != "" {
				tagParts = append(tagParts, val)
			}
		case "summary":
			summary = val
		}
	}

	if tmpFilePath == "" {
		return nil, validationProblem("missing file field")
	}
	meta := library.UploadMetadata{Title: title, Tags: strings.Join(tagParts, ", "), Summary: summary}
	pubID, committed, err := s.lib.CommitUploadedFile(ctx, tmpFilePath, origName, meta)
	if committed {
		tmpFilePath = ""
	}
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	arc, err := s.store.GetArchive(ctx, pubID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	return &uploadOutput{Status: http.StatusCreated, Body: toArchiveDTO(arc)}, nil
}

// ---------- pages ----------

type listPagesInput struct {
	ID    string `path:"id" doc:"Archive public ID" minLength:"1"`
	Force bool   `query:"force" doc:"Invalidate the cached page list before reading"`
}

func (s *Server) listPages(ctx context.Context, in *listPagesInput) (*pagesOutput, error) {
	rec, err := s.store.GetArchiveRecord(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		return nil, serverProblem(err)
	}
	if in.Force {
		s.pool.Invalidate(abs)
	}
	pageMetas, err := s.pool.ListPages(abs)
	if errors.Is(err, os.ErrNotExist) {
		return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive file not found")
	}
	if err != nil {
		return nil, serverProblem(err)
	}
	if int64(len(pageMetas)) != rec.PageCount {
		_ = s.store.UpdatePageCount(ctx, in.ID, int64(len(pageMetas)))
	}
	out := &pagesOutput{}
	out.Body.Pages = make([]pageItemDTO, len(pageMetas))
	for i, pm := range pageMetas {
		out.Body.Pages[i] = pageItemDTO{
			Index: pm.Index,
			Path:  pm.Path,
			URL:   fmt.Sprintf("/api/v1/archives/%s/pages/%d", url.PathEscape(in.ID), pm.Index),
		}
	}
	return out, nil
}

type getPageInput struct {
	ID          string `path:"id" doc:"Archive public ID" minLength:"1"`
	Index       int    `path:"index" doc:"1-based page index in reading order" minimum:"1"`
	IfNoneMatch string `header:"If-None-Match" doc:"ETag from a previous response (conditional request)"`
}

func streamStatusResponse(status int, header map[string]string, write func(w io.Writer)) *huma.StreamResponse {
	return &huma.StreamResponse{Body: func(ctx huma.Context) {
		for k, v := range header {
			ctx.SetHeader(k, v)
		}
		ctx.SetStatus(status)
		if write != nil {
			write(ctx.BodyWriter())
		}
	}}
}

func (s *Server) getPage(ctx context.Context, in *getPageInput) (*huma.StreamResponse, error) {
	rec, err := s.store.GetArchiveRecord(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	etag := fmt.Sprintf(`"%s-%d"`, hex.EncodeToString(rec.Fingerprint), in.Index)
	if matchesETag(in.IfNoneMatch, etag) {
		return streamStatusResponse(http.StatusNotModified, map[string]string{
			"ETag": etag, "Cache-Control": cacheControlPage,
		}, nil), nil
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		return nil, serverProblem(err)
	}
	stream, err := s.pool.OpenPageByIndex(abs, in.Index)
	if errors.Is(err, archive.ErrPageNotFound) || errors.Is(err, os.ErrNotExist) {
		return nil, problemErr(http.StatusNotFound, "not_found", "page not found")
	}
	if err != nil {
		return nil, serverProblem(err)
	}
	header := map[string]string{
		"ETag":          etag,
		"Content-Type":  stream.ContentType,
		"Cache-Control": cacheControlPage,
	}
	if stream.Size > 0 {
		header["Content-Length"] = strconv.FormatInt(stream.Size, 10)
	}
	return &huma.StreamResponse{Body: func(hctx huma.Context) {
		for k, v := range header {
			hctx.SetHeader(k, v)
		}
		defer stream.Close()
		_, _ = io.Copy(hctx.BodyWriter(), stream)
	}}, nil
}

// ---------- thumbnail ----------

type thumbnailInput struct {
	ID          string `path:"id" doc:"Archive public ID" minLength:"1"`
	Page        int    `query:"page" doc:"1-based page used as thumbnail; omit or 0 for the cover" minimum:"0"`
	NoFallback  bool   `query:"noFallback" doc:"Do not fall back to the raw page image (reserved; currently informational)"`
	IfNoneMatch string `header:"If-None-Match" doc:"ETag from a previous response"`
}

// fileContentETag returns a strong ETag derived from the file contents,
// so regenerated thumbnails never share an ETag with previous bytes.
func fileContentETag(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return `"` + hex.EncodeToString(h.Sum(nil)) + `"`, nil
}

func fileStreamResponse(path, etag, contentType string) (*huma.StreamResponse, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
	}
	var size int64
	if st, err := f.Stat(); err == nil {
		size = st.Size()
	}
	return &huma.StreamResponse{Body: func(ctx huma.Context) {
		defer f.Close()
		ctx.SetHeader("ETag", etag)
		ctx.SetHeader("Cache-Control", cacheControlThumbnail)
		ctx.SetHeader("Content-Type", contentType)
		if size > 0 {
			ctx.SetHeader("Content-Length", strconv.FormatInt(size, 10))
		}
		_, _ = io.Copy(ctx.BodyWriter(), f)
	}}, nil
}

func bytesStreamResponse(data []byte, contentType, etag string) *huma.StreamResponse {
	return &huma.StreamResponse{Body: func(ctx huma.Context) {
		ctx.SetHeader("Cache-Control", cacheControlThumbnail)
		ctx.SetHeader("Content-Type", contentType)
		ctx.SetHeader("Content-Length", strconv.Itoa(len(data)))
		if etag != "" {
			ctx.SetHeader("ETag", etag)
		}
		_, _ = ctx.BodyWriter().Write(data)
	}}
}

// rawPageFallback serves the raw source page for formats that cannot be
// thumbnailed to WebP. Its ETag is keyed to the immutable source page
// (archive fingerprint + page, "-raw" suffix) so it never collides with
// the WebP thumbnail ETag for the same URL.
func (s *Server) rawPageFallback(abs string, pageIndex int, rec store.ArchiveRecord, ifNoneMatch string) (*huma.StreamResponse, error) {
	etag := fmt.Sprintf(`"%s-p%d-raw"`, hex.EncodeToString(rec.Fingerprint), pageIndex)
	if matchesETag(ifNoneMatch, etag) {
		return streamStatusResponse(http.StatusNotModified, map[string]string{
			"ETag": etag, "Cache-Control": cacheControlThumbnail,
		}, nil), nil
	}
	raw, meta, err := s.pool.ReadPageByIndex(abs, pageIndex, nil)
	if err != nil {
		return nil, problemErr(http.StatusNotFound, "not_found", "page not found")
	}
	ct := meta.ContentType
	if ct == "" {
		ct = http.DetectContentType(raw)
	}
	return bytesStreamResponse(raw, ct, etag), nil
}

func (s *Server) getThumbnail(ctx context.Context, in *thumbnailInput) (*huma.StreamResponse, error) {
	rec, err := s.store.GetArchiveRecord(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		return nil, serverProblem(err)
	}

	if in.Page > 0 {
		thumbPath, err := s.thumbs.EnsurePageThumb(ctx, rec.PublicID, abs, in.Page, false)
		if errors.Is(err, thumb.ErrUnsupportedFormat) {
			return s.rawPageFallback(abs, in.Page, rec, in.IfNoneMatch)
		}
		if err != nil {
			return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
		}
		etag, err := fileContentETag(thumbPath)
		if err != nil {
			return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
		}
		if matchesETag(in.IfNoneMatch, etag) {
			return streamStatusResponse(http.StatusNotModified, map[string]string{
				"ETag": etag, "Cache-Control": cacheControlThumbnail,
			}, nil), nil
		}
		return fileStreamResponse(thumbPath, etag, "image/webp")
	}

	// Cover thumbnail with fast zero-I/O 304 via DB hash.
	coverPage := rec.ThumbPage
	if coverPage < 1 {
		coverPage = 1
	}
	if rec.ThumbHash != "" {
		quoted := `"` + rec.ThumbHash + `"`
		if matchesETag(in.IfNoneMatch, quoted) {
			return streamStatusResponse(http.StatusNotModified, map[string]string{
				"ETag": quoted, "Cache-Control": cacheControlThumbnail,
			}, nil), nil
		}
	}
	thumbPath, hash, err := s.thumbs.EnsureCover(ctx, rec.PublicID, abs, coverPage, false)
	if errors.Is(err, thumb.ErrUnsupportedFormat) {
		return s.rawPageFallback(abs, coverPage, rec, in.IfNoneMatch)
	}
	if err != nil {
		return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
	}
	if hash != "" && hash != rec.ThumbHash {
		_ = s.store.UpdateThumbnailPage(ctx, rec.PublicID, coverPage, hash)
		rec.ThumbHash = hash
	}
	etag := rec.ThumbHash
	if etag == "" {
		etag = fmt.Sprintf("%s-c%d", hex.EncodeToString(rec.Fingerprint), coverPage)
	}
	return fileStreamResponse(thumbPath, `"`+etag+`"`, "image/webp")
}

type updateThumbnailInput struct {
	ID   string `path:"id" doc:"Archive public ID" minLength:"1"`
	Body struct {
		Page int `json:"page" doc:"1-based page to use as cover" minimum:"1"`
	}
}

type updateThumbnailOutput struct {
	Body struct {
		ArchiveID string `json:"archiveId" doc:"Archive public ID"`
		Page      int    `json:"page" doc:"1-based cover page now in effect"`
	}
}

func (s *Server) updateThumbnail(ctx context.Context, in *updateThumbnailInput) (*updateThumbnailOutput, error) {
	page := in.Body.Page
	rec, err := s.store.GetArchiveRecord(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		return nil, serverProblem(err)
	}
	_, hash, err := s.thumbs.EnsureCover(ctx, rec.PublicID, abs, page, true)
	if err != nil && !errors.Is(err, thumb.ErrUnsupportedFormat) {
		return nil, serverProblem(err)
	}
	if err := s.store.UpdateThumbnailPage(ctx, rec.PublicID, page, hash); err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	out := &updateThumbnailOutput{}
	out.Body.ArchiveID = in.ID
	out.Body.Page = page
	return out, nil
}

// ---------- download ----------

type downloadInput struct {
	ID string `path:"id" doc:"Archive public ID" minLength:"1"`
}

func (s *Server) downloadArchive(ctx context.Context, in *downloadInput) (*huma.StreamResponse, error) {
	rec, err := s.store.GetArchiveRecord(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	abs, err := s.lib.Root().AbsPath(rec.RelPath)
	if err != nil {
		return nil, serverProblem(err)
	}
	st, err := os.Stat(abs)
	if err != nil {
		return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive file not found")
	}
	if st.IsDir() {
		pages, err := s.pool.ListPages(abs)
		if err != nil || len(pages) == 0 {
			return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive file not found")
		}
		dlName := filepath.Base(abs) + ".cbz"
		return &huma.StreamResponse{Body: func(hctx huma.Context) {
			hctx.SetHeader("Content-Type", "application/vnd.comicbook+zip")
			hctx.SetHeader("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, sanitizeHeaderFilename(dlName), url.PathEscape(dlName)))
			hctx.SetHeader("Cache-Control", cacheControlNoStore)
			_ = archive.WriteFolderPagesAsCBZ(hctx.BodyWriter(), pages)
		}}, nil
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive file not found")
	}
	dlName := filepath.Base(abs)
	return &huma.StreamResponse{Body: func(hctx huma.Context) {
		defer f.Close()
		_, w := humago.Unwrap(hctx)
		w.Header().Set("Content-Type", "application/vnd.comicbook+zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, sanitizeHeaderFilename(dlName), url.PathEscape(dlName)))
		w.Header().Set("Cache-Control", cacheControlNoStore)
		http.ServeContent(w, mustRequest(hctx), dlName, st.ModTime(), f)
	}}, nil
}

func mustRequest(ctx huma.Context) *http.Request {
	r, _ := humago.Unwrap(ctx)
	return r
}

// ---------- TOC ----------

type upsertTocInput struct {
	ID   string `path:"id" doc:"Archive public ID" minLength:"1"`
	Body struct {
		Page  int    `json:"page" doc:"1-based page number" minimum:"1"`
		Title string `json:"title,omitempty" doc:"Entry title (defaults to Page <n>)" maxLength:"500"`
	}
}

type tocOutput struct {
	Body model.TocEntry
}

func (s *Server) upsertToc(ctx context.Context, in *upsertTocInput) (*tocOutput, error) {
	title := strings.TrimSpace(in.Body.Title)
	if err := s.store.UpsertToc(ctx, in.ID, in.Body.Page, title); err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	if title == "" {
		title = fmt.Sprintf("Page %d", in.Body.Page)
	}
	return &tocOutput{Body: model.TocEntry{Name: title, Page: in.Body.Page}}, nil
}

type deleteTocInput struct {
	ID   string `path:"id" doc:"Archive public ID" minLength:"1"`
	Page int    `path:"page" doc:"1-based page number" minimum:"1"`
}

func (s *Server) deleteToc(ctx context.Context, in *deleteTocInput) (*noContentOutput, error) {
	if err := s.store.DeleteToc(ctx, in.ID, in.Page); err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	return &noContentOutput{Status: http.StatusNoContent}, nil
}

// ---------- extract metadata ----------

type extractMetadataInput struct {
	ID   string `path:"id" doc:"Archive public ID" minLength:"1"`
	Body *struct {
		Apply bool `json:"apply,omitempty" doc:"Apply the preview to the archive when true"`
	}
}

type extractMetadataOutput struct {
	Body metadataExtractDTO
}

func (s *Server) extractMetadata(ctx context.Context, in *extractMetadataInput) (*extractMetadataOutput, error) {
	apply := in.Body != nil && in.Body.Apply
	preview, err := s.lib.ExtractArchiveMetadata(ctx, in.ID, apply)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	return &extractMetadataOutput{Body: toMetadataExtractDTO(preview, apply)}, nil
}

// ---------- registration ----------

func binaryResponse(contentType, description string) map[string]*huma.Response {
	return map[string]*huma.Response{
		"200": {Description: description, Content: map[string]*huma.MediaType{
			contentType: {Schema: &huma.Schema{Type: "string", Format: "binary"}},
		}},
		"304": {Description: "Not Modified (ETag matched)"},
	}
}

func (s *Server) registerArchives(api huma.API) {
	const jsonMax = 1 << 20
	huma.Register(api, huma.Operation{
		OperationID: "getArchive", Method: http.MethodGet, Path: "/archives/{id}",
		Summary: "Get an archive", Tags: []string{"Archives"},
		Description: "Get a single archive by its public ID, including visible tags and reading state.",
	}, s.getArchive)

	huma.Register(api, huma.Operation{
		OperationID: "updateArchive", Method: http.MethodPatch, Path: "/archives/{id}",
		Summary: "Update archive metadata and reading state", Tags: []string{"Archives"},
		Description:  "Atomically update title, summary, tags, reading progress, and flags. Omitted fields are left unchanged; an empty title is ignored. Progress is applied before explicit flags, so an explicit isNew in the same request wins.",
		MaxBodyBytes: jsonMax,
	}, s.patchArchive)

	huma.Register(api, huma.Operation{
		OperationID: "deleteArchive", Method: http.MethodDelete, Path: "/archives/{id}",
		Summary: "Delete an archive and its files", Tags: []string{"Archives"},
		Description: "Delete an archive record and its underlying file from disk.",
	}, s.deleteArchive)

	huma.Register(api, huma.Operation{
		OperationID: "batchUpdateArchiveTags", Method: http.MethodPost, Path: "/archives/batch-tags",
		Summary: "Atomically add/remove tags on multiple archives", Tags: []string{"Archives"},
		Description:  "Atomically add or remove tags on multiple archives. The whole batch is rolled back if any archive is not found or any tag is invalid.",
		MaxBodyBytes: 4 << 20,
	}, s.batchTags)

	huma.Register(api, huma.Operation{
		OperationID: "reconcileArchiveTaggerTags", Method: http.MethodPost, Path: "/archives/{id}/tagger-tags",
		Summary: "Reconcile tags owned by the external tagger", Tags: []string{"Archives"},
		Description:  "Atomically replace the tags owned by the external tagger (source 'tagger') with the desired set. Tags already present as manual, auto, or suppressed are left unchanged and reported as skipped; stale tagger tags absent from the desired set are deleted. Repeating the same request is a no-op.",
		MaxBodyBytes: jsonMax,
	}, s.reconcileTaggerTags)

	huma.Register(api, huma.Operation{
		OperationID: "uploadArchive", Method: http.MethodPost, Path: "/archives",
		Summary: "Upload a CBZ/ZIP archive", Tags: []string{"Archives"},
		Description:   "Upload a CBZ or ZIP archive as multipart form data and index it into the library. The file is streamed to disk without buffering it in memory.",
		DefaultStatus: http.StatusCreated,
	}, s.uploadArchive)

	huma.Register(api, huma.Operation{
		OperationID: "listArchivePages", Method: http.MethodGet, Path: "/archives/{id}/pages",
		Summary: "List pages of an archive", Tags: []string{"Archives"},
		Description: "List the image pages of an archive in reading order, with a URL for fetching each page image.",
	}, s.listPages)

	huma.Register(api, huma.Operation{
		OperationID: "getArchivePage", Method: http.MethodGet, Path: "/archives/{id}/pages/{index}",
		Summary: "Stream a page image", Tags: []string{"Archives"},
		Description: "Stream one page image by its 1-based index in reading order. Supports ETag conditional requests.",
		Responses:   binaryResponse("image/*", "Page image"),
	}, s.getPage)

	huma.Register(api, huma.Operation{
		OperationID: "getArchiveThumbnail", Method: http.MethodGet, Path: "/archives/{id}/thumbnail",
		Summary: "Get cover or page thumbnail (WebP)", Tags: []string{"Archives"},
		Description: "Get a WebP thumbnail: the cover by default, or a specific page with the page query parameter. Unsupported page formats fall back to the raw page image. Thumbnails must be revalidated (Cache-Control: private, no-cache) and carry content-derived ETags.",
		Responses:   binaryResponse("image/webp", "Thumbnail image"),
	}, s.getThumbnail)

	huma.Register(api, huma.Operation{
		OperationID: "updateArchiveThumbnail", Method: http.MethodPut, Path: "/archives/{id}/thumbnail",
		Summary: "Set the cover thumbnail page", Tags: []string{"Archives"},
		Description:  "Set which page is used as the archive cover thumbnail and regenerate the cover.",
		MaxBodyBytes: jsonMax,
	}, s.updateThumbnail)

	huma.Register(api, huma.Operation{
		OperationID: "downloadArchive", Method: http.MethodGet, Path: "/archives/{id}/download",
		Summary: "Download the archive file (CBZ)", Tags: []string{"Archives"},
		Description: "Download the archive file. Folder archives are streamed as an on-the-fly CBZ.",
		Responses:   binaryResponse("application/vnd.comicbook+zip", "Archive file"),
	}, s.downloadArchive)

	huma.Register(api, huma.Operation{
		OperationID: "upsertArchiveToc", Method: http.MethodPut, Path: "/archives/{id}/toc",
		Summary: "Add or update a table-of-contents entry", Tags: []string{"Archives"},
		Description:  "Add or update a table-of-contents entry for a page.",
		MaxBodyBytes: jsonMax,
	}, s.upsertToc)

	huma.Register(api, huma.Operation{
		OperationID: "deleteArchiveToc", Method: http.MethodDelete, Path: "/archives/{id}/toc/{page}",
		Summary: "Delete a table-of-contents entry", Tags: []string{"Archives"},
		Description: "Delete a table-of-contents entry for a page.",
	}, s.deleteToc)

	huma.Register(api, huma.Operation{
		OperationID: "extractArchiveMetadata", Method: http.MethodPost, Path: "/archives/{id}/extract-metadata",
		Summary: "Preview or apply path-rule metadata extraction", Tags: []string{"Archives"},
		Description:  "Re-evaluate path metadata rules for one archive. By default this is a preview only; set apply=true to persist title and auto-tag changes.",
		MaxBodyBytes: jsonMax,
	}, s.extractMetadata)
}
