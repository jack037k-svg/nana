package api

import (
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"nana/internal/archive"
	"nana/internal/library"
	"nana/internal/store"
	"nana/internal/thumb"
)

const defaultMaxUploadBytes int64 = 2048 << 20

// Server wires HTTP routes for nana's standalone Go + SQLite backend.
type Server struct {
	store          *store.Store
	pool           *archive.Pool
	thumbs         *thumb.Manager
	lib            *library.Service
	api            huma.API
	maxUploadBytes int64
}

// NewServer creates a new standalone API server.
func NewServer(st *store.Store, pool *archive.Pool, thumbs *thumb.Manager, lib *library.Service) *Server {
	return &Server{
		store:          st,
		pool:           pool,
		thumbs:         thumbs,
		lib:            lib,
		maxUploadBytes: defaultMaxUploadBytes,
	}
}

// SetMaxUploadBytes overrides the maximum accepted uploaded file size in bytes.
func (s *Server) SetMaxUploadBytes(n int64) {
	if n > 0 {
		s.maxUploadBytes = n
	}
}

const apiDescription = `nana comic library API.

Authentication: none. This API trusts the network it is exposed on and must only be served on a trusted LAN or VPN (or behind an authenticating reverse proxy).

Conventions: all timestamps are Unix seconds (int64). Arrays are always present (never null).`

// Register attaches all /api/v1 routes to mux via Huma.
func (s *Server) Register(mux *http.ServeMux) {
	installProblemFactory()

	config := huma.DefaultConfig("nana API", library.AppVersion)
	config.Info.Description = apiDescription
	config.Tags = []*huma.Tag{
		{Name: "Archives", Description: "Library archives, pages, thumbnails, downloads and metadata"},
		{Name: "Tags", Description: "Tag statistics and previews"},
		{Name: "Jobs", Description: "Background job status and control"},
		{Name: "Library", Description: "Library operations such as scanning and missing-archive handling"},
		{Name: "System", Description: "Health, server information and maintenance"},
	}
	config.CreateHooks = nil
	config.SchemasPath = ""
	// No interactive docs page: the built-in renderers load their UI from a
	// CDN, which is useless on an offline LAN. The committed
	// api/openapi.yaml (also served live) is the documentation.
	config.DocsPath = ""
	config.RejectUnknownQueryParameters = true

	api := humago.NewWithPrefix(mux, "/api/v1", config)
	s.api = api

	s.registerHealth(api)
	s.registerArchives(api)
	s.registerSearch(api)
	s.registerTags(api)
	s.registerPreferences(api)
	s.registerSystem(api)

	applySpecFixups(api)
}

// applySpecFixups patches the generated OpenAPI document for the two places where
// runtime behavior cannot be expressed through Huma input structs:
// the streaming upload operation and the custom error code.
func applySpecFixups(api huma.API) {
	oapi := api.OpenAPI()
	if oapi == nil {
		return
	}
	if item, ok := oapi.Paths["/archives"]; ok && item != nil && item.Post != nil {
		item.Post.RequestBody = &huma.RequestBody{
			Required: true,
			Content: map[string]*huma.MediaType{
				"multipart/form-data": {Schema: &huma.Schema{
					Type:     "object",
					Required: []string{"file"},
					Properties: map[string]*huma.Schema{
						"file":    {Type: "string", Format: "binary", Description: "CBZ/ZIP archive file (.cbz or .zip)"},
						"title":   {Type: "string", Description: "Optional title override"},
						"tags":    {Type: "string", Description: "Optional comma-separated tags (namespace:text entries)"},
						"summary": {Type: "string", Description: "Optional summary"},
					},
				}},
			},
		}
	}
	type schemaMapper interface {
		Map() map[string]*huma.Schema
	}
	if reg, ok := oapi.Components.Schemas.(schemaMapper); ok {
		sch, ok := reg.Map()["Problem"]
		if !ok {
			sch, ok = reg.Map()["ErrorModel"]
		}
		if ok && sch != nil {
			if sch.Properties == nil {
				sch.Properties = map[string]*huma.Schema{}
			}
			sch.Properties["code"] = &huma.Schema{
				Type:        "string",
				Enum:        problemCodes,
				Description: "Stable machine-readable error code",
			}
		}
	}
}
