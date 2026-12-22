package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/danielgtaylor/huma/v2"

	"nana/internal/archive"
	"nana/internal/library"
	"nana/internal/model"
	"nana/internal/store"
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
	Progress   *int64   `json:"progress,omitempty" doc:"Reading progress page (1-based page number last read; 0 for unread)" minimum:"0"`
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
		if isReservedNamespace(t.Namespace) {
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

const maxUploadFieldBytes = 1 << 20

func copyUploadPart(dst io.Writer, src io.Reader, maxBytes int64) (readErr, writeErr error, exceeded bool) {
	if maxBytes <= 0 {
		maxBytes = defaultMaxUploadBytes
	}
	buf := make([]byte, 32*1024)
	var written int64
	for {
		nr, rerr := src.Read(buf)
		if nr > 0 {
			if written+int64(nr) > maxBytes {
				return nil, nil, true
			}
			nw, werr := dst.Write(buf[:nr])
			written += int64(nw)
			if werr != nil {
				return nil, werr, false
			}
			if nr != nw {
				return nil, io.ErrShortWrite, false
			}
		}
		if rerr == io.EOF {
			return nil, nil, false
		}
		if rerr != nil {
			return rerr, nil, false
		}
	}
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
			readErr, writeErr, exceeded := copyUploadPart(tmp, part, s.maxUploadBytes)
			closeErr := tmp.Close()
			_ = part.Close()
			if exceeded {
				return nil, problemErr(http.StatusRequestEntityTooLarge, "payload_too_large", "uploaded file exceeds maximum allowed size")
			}
			if readErr != nil {
				return nil, validationProblem("upload interrupted: " + readErr.Error())
			}
			if writeErr != nil {
				return nil, serverProblem(writeErr)
			}
			if closeErr != nil {
				return nil, serverProblem(closeErr)
			}
			continue
		}

		valBytes, err := io.ReadAll(io.LimitReader(part, maxUploadFieldBytes+1))
		_ = part.Close()
		if err != nil {
			return nil, validationProblem("failed to read form field: " + err.Error())
		}
		if len(valBytes) > maxUploadFieldBytes {
			return nil, problemErr(http.StatusRequestEntityTooLarge, "payload_too_large", "form field exceeds maximum allowed size")
		}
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
	if utf8.RuneCountInString(title) > 1000 {
		return nil, validationProblem("title exceeds maximum length of 1000 characters")
	}
	if utf8.RuneCountInString(summary) > 10000 {
		return nil, validationProblem("summary exceeds maximum length of 10000 characters")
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

	s.registerMedia(api)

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
