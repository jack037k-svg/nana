package api

import (
	"flag"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var updateSpec = flag.Bool("update-spec", false, "update the committed api/openapi.yaml snapshot")

func specPath(t *testing.T) string {
	t.Helper()
	return filepath.Join("..", "..", "api", "openapi.yaml")
}

func fetchSpec(t *testing.T) string {
	t.Helper()
	mux := http.NewServeMux()
	NewServer(nil, nil, nil, nil).Register(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/openapi.yaml", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/openapi.yaml status=%d body=%s", rec.Code, rec.Body.String())
	}
	return rec.Body.String()
}

func TestDocsEndpointDisabled(t *testing.T) {
	mux := http.NewServeMux()
	NewServer(nil, nil, nil, nil).Register(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/docs", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("GET /api/v1/docs status=%d, want 404 (no CDN-backed docs UI)", rec.Code)
	}
}

func TestOpenAPISpecSnapshot(t *testing.T) {
	got := fetchSpec(t)
	if !strings.Contains(got, "openapi: 3.1.0") {
		t.Fatalf("spec is not OpenAPI 3.1: %.200s", got)
	}
	if !strings.Contains(got, "multipart/form-data") {
		t.Fatal("spec missing injected upload requestBody")
	}
	if !strings.Contains(got, "archive_not_found") {
		t.Fatal("spec missing injected error code enum")
	}
	path := specPath(t)
	if *updateSpec {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatalf("mkdir api dir: %v", err)
		}
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatalf("write spec: %v", err)
		}
		return
	}
	wantBytes, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read committed spec (run with -update-spec to create): %v", err)
	}
	if got != string(wantBytes) {
		t.Fatalf("api/openapi.yaml is stale; regenerate with: go test ./internal/api -run TestOpenAPISpecSnapshot -update-spec")
	}
}
