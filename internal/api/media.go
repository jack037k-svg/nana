package api

import (
	"bytes"
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"nana/internal/archive"
	"nana/internal/httputil"
	"nana/internal/store"
	"nana/internal/thumb"
)

func problemDefaultResponse() *huma.Response {
	return &huma.Response{
		Description: "Error",
		Content: map[string]*huma.MediaType{
			"application/problem+json": {Schema: &huma.Schema{Ref: "#/components/schemas/Problem"}},
		},
	}
}

func etagBinaryResponse(contentType, description string) map[string]*huma.Response {
	return map[string]*huma.Response{
		"200": {Description: description, Content: map[string]*huma.MediaType{
			contentType: {Schema: &huma.Schema{Type: "string", Format: "binary"}},
		}},
		"304":     {Description: "Not Modified (ETag matched)"},
		"default": problemDefaultResponse(),
	}
}

func downloadBinaryResponse(contentType, description string) map[string]*huma.Response {
	return map[string]*huma.Response{
		"200": {Description: description, Content: map[string]*huma.MediaType{
			contentType: {Schema: &huma.Schema{Type: "string", Format: "binary"}},
		}},
		"default": problemDefaultResponse(),
	}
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

func bytesStreamResponse(data []byte, contentType, etag string) *huma.StreamResponse {
	return &huma.StreamResponse{Body: func(ctx huma.Context) {
		ctx.SetHeader("Cache-Control", cacheControlThumbnail)
		ctx.SetHeader("Content-Type", contentType)
		ctx.SetHeader("Content-Length", strconv.Itoa(len(data)))
		ctx.SetHeader("Content-Security-Policy", contentSecurityPolicySandbox)
		if etag != "" {
			ctx.SetHeader("ETag", etag)
		}
		_, _ = ctx.BodyWriter().Write(data)
	}}
}

func mustRequest(ctx huma.Context) *http.Request {
	r, _ := humago.Unwrap(ctx)
	return r
}

// ---------- pages ----------

type listPagesInput struct {
	ID    string `path:"id" doc:"Archive public ID" minLength:"1"`
	Force bool   `query:"force" doc:"Invalidate the cached page list before reading"`
}

func (s *Server) listPages(ctx context.Context, in *listPagesInput) (*pagesOutput, error) {
	pageMetas, err := s.lib.ListArchivePages(ctx, in.ID, in.Force)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
		return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive not found")
	}
	if err != nil {
		return nil, serverProblem(err)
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

func (s *Server) getPage(ctx context.Context, in *getPageInput) (*huma.StreamResponse, error) {
	rec, err := s.store.GetArchiveRecord(ctx, in.ID)
	if err != nil {
		return nil, storeProblem(err, "archive_not_found")
	}
	etag := fmt.Sprintf(`"%s-%d"`, hex.EncodeToString(rec.Fingerprint), in.Index)
	if httputil.MatchesETag(in.IfNoneMatch, etag) {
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
		"ETag":                    etag,
		"Content-Type":            stream.ContentType,
		"Cache-Control":           cacheControlPage,
		"Content-Security-Policy": contentSecurityPolicySandbox,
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
	NoFallback  bool   `query:"noFallback" doc:"Return 404 instead of falling back to the raw page image when the page format cannot be thumbnailed"`
	IfNoneMatch string `header:"If-None-Match" doc:"ETag from a previous response"`
}

// rawPageFallback streams the raw source page for formats that cannot be
// thumbnailed to WebP. Its ETag is keyed to the immutable source page
// (archive fingerprint + page, "-raw" suffix) so it never collides with
// the WebP thumbnail ETag for the same URL.
func (s *Server) rawPageFallback(abs string, pageIndex int, rec store.ArchiveRecord, ifNoneMatch string) (*huma.StreamResponse, error) {
	etag := fmt.Sprintf(`"%s-p%d-raw"`, hex.EncodeToString(rec.Fingerprint), pageIndex)
	if httputil.MatchesETag(ifNoneMatch, etag) {
		return streamStatusResponse(http.StatusNotModified, map[string]string{
			"ETag": etag, "Cache-Control": cacheControlThumbnail,
		}, nil), nil
	}
	stream, err := s.pool.OpenPageByIndex(abs, pageIndex)
	if errors.Is(err, archive.ErrPageNotFound) || errors.Is(err, os.ErrNotExist) {
		return nil, problemErr(http.StatusNotFound, "not_found", "page not found")
	}
	if err != nil {
		return nil, serverProblem(err)
	}
	ct := stream.ContentType
	var reader io.Reader = stream
	if ct == "" {
		sniff := make([]byte, 512)
		n, rerr := io.ReadFull(stream, sniff)
		if rerr != nil && !errors.Is(rerr, io.EOF) && !errors.Is(rerr, io.ErrUnexpectedEOF) {
			_ = stream.Close()
			return nil, serverProblem(rerr)
		}
		sniff = sniff[:n]
		ct = http.DetectContentType(sniff)
		reader = io.MultiReader(bytes.NewReader(sniff), stream)
	}
	header := map[string]string{
		"ETag":                    etag,
		"Cache-Control":           cacheControlThumbnail,
		"Content-Type":            ct,
		"Content-Security-Policy": contentSecurityPolicySandbox,
	}
	if stream.Size > 0 {
		header["Content-Length"] = strconv.FormatInt(stream.Size, 10)
	}
	return &huma.StreamResponse{Body: func(hctx huma.Context) {
		for k, v := range header {
			hctx.SetHeader(k, v)
		}
		defer stream.Close()
		_, _ = io.Copy(hctx.BodyWriter(), reader)
	}}, nil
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
			if in.NoFallback {
				return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
			}
			return s.rawPageFallback(abs, in.Page, rec, in.IfNoneMatch)
		}
		if errors.Is(err, archive.ErrPageNotFound) || errors.Is(err, os.ErrNotExist) {
			return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
		}
		if err != nil {
			return nil, serverProblem(err)
		}
		data, err := os.ReadFile(thumbPath)
		if errors.Is(err, os.ErrNotExist) {
			return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
		}
		if err != nil {
			return nil, serverProblem(err)
		}
		sum := sha256.Sum256(data)
		etag := `"` + hex.EncodeToString(sum[:]) + `"`
		if httputil.MatchesETag(in.IfNoneMatch, etag) {
			return streamStatusResponse(http.StatusNotModified, map[string]string{
				"ETag": etag, "Cache-Control": cacheControlThumbnail,
			}, nil), nil
		}
		return bytesStreamResponse(data, "image/webp", etag), nil
	}

	// Cover thumbnail with fast zero-I/O 304 via DB hash.
	coverPage := rec.ThumbPage
	if coverPage < 1 {
		coverPage = 1
	}
	if rec.ThumbHash != "" {
		quoted := `"` + rec.ThumbHash + `"`
		if httputil.MatchesETag(in.IfNoneMatch, quoted) {
			return streamStatusResponse(http.StatusNotModified, map[string]string{
				"ETag": quoted, "Cache-Control": cacheControlThumbnail,
			}, nil), nil
		}
	}
	thumbPath, hash, err := s.thumbs.EnsureCover(ctx, rec.PublicID, abs, coverPage, false)
	if errors.Is(err, thumb.ErrUnsupportedFormat) {
		if in.NoFallback {
			return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
		}
		return s.rawPageFallback(abs, coverPage, rec, in.IfNoneMatch)
	}
	if errors.Is(err, archive.ErrPageNotFound) || errors.Is(err, os.ErrNotExist) {
		return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
	}
	if err != nil {
		return nil, serverProblem(err)
	}
	data, err := os.ReadFile(thumbPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil, problemErr(http.StatusNotFound, "not_found", "thumbnail not found")
	}
	if err != nil {
		return nil, serverProblem(err)
	}
	if hash == "" && rec.ThumbHash == "" {
		sum := sha1.Sum(data)
		hash = hex.EncodeToString(sum[:8])
	}
	if hash != "" && hash != rec.ThumbHash {
		_ = s.store.UpdateThumbnailPage(ctx, rec.PublicID, coverPage, hash)
		rec.ThumbHash = hash
	}
	etag := rec.ThumbHash
	if etag == "" {
		etag = fmt.Sprintf("%s-c%d", hex.EncodeToString(rec.Fingerprint), coverPage)
	}
	quotedETag := `"` + etag + `"`
	if httputil.MatchesETag(in.IfNoneMatch, quotedETag) {
		return streamStatusResponse(http.StatusNotModified, map[string]string{
			"ETag": quotedETag, "Cache-Control": cacheControlThumbnail,
		}, nil), nil
	}
	return bytesStreamResponse(data, "image/webp", quotedETag), nil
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
	if err := s.lib.UpdateCoverThumbnail(ctx, in.ID, page); err != nil {
		if errors.Is(err, store.ErrNotFound) || errors.Is(err, os.ErrNotExist) || errors.Is(err, archive.ErrPageNotFound) {
			return nil, problemErr(http.StatusNotFound, "archive_not_found", "archive not found")
		}
		return nil, serverProblem(err)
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
			hctx.SetHeader("Content-Disposition", contentDispositionAttachment(dlName))
			hctx.SetHeader("Cache-Control", cacheControlNoStore)
			if err := archive.WriteFolderPagesAsCBZ(hctx.BodyWriter(), pages); err != nil {
				if req := mustRequest(hctx); req == nil || req.Context().Err() == nil {
					slog.Warn("failed to stream folder archive as CBZ", "archiveId", rec.PublicID, "error", err)
				}
			}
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
		w.Header().Set("Content-Disposition", contentDispositionAttachment(dlName))
		w.Header().Set("Cache-Control", cacheControlNoStore)
		http.ServeContent(w, mustRequest(hctx), dlName, st.ModTime(), f)
	}}, nil
}

func (s *Server) registerMedia(api huma.API) {
	const jsonMax = 1 << 20
	huma.Register(api, huma.Operation{
		OperationID: "listArchivePages", Method: http.MethodGet, Path: "/archives/{id}/pages",
		Summary: "List pages of an archive", Tags: []string{"Archives"},
		Description: "List the image pages of an archive in reading order, with a URL for fetching each page image.",
	}, s.listPages)

	huma.Register(api, huma.Operation{
		OperationID: "getArchivePage", Method: http.MethodGet, Path: "/archives/{id}/pages/{index}",
		Summary: "Stream a page image", Tags: []string{"Archives"},
		Description: "Stream one page image by its 1-based index in reading order. Supports ETag conditional requests.",
		Responses:   etagBinaryResponse("image/*", "Page image"),
	}, s.getPage)

	huma.Register(api, huma.Operation{
		OperationID: "getArchiveThumbnail", Method: http.MethodGet, Path: "/archives/{id}/thumbnail",
		Summary: "Get cover or page thumbnail (WebP)", Tags: []string{"Archives"},
		Description: "Get a WebP thumbnail: the cover by default, or a specific page with the page query parameter. Unsupported page formats fall back to the raw page image unless noFallback is true. Thumbnails must be revalidated (Cache-Control: private, no-cache) and carry content-derived ETags.",
		Responses:   etagBinaryResponse("image/webp", "Thumbnail image"),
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
		Responses:   downloadBinaryResponse("application/vnd.comicbook+zip", "Archive file"),
	}, s.downloadArchive)
}
