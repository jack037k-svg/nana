package api

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
)

// ---------- health & server info ----------

type healthOutput struct {
	Body struct {
		Status string `json:"status" doc:"Service health" example:"ok"`
	}
}

func (s *Server) getHealth(ctx context.Context, in *struct{}) (*healthOutput, error) {
	out := &healthOutput{}
	out.Body.Status = "ok"
	return out, nil
}

type serverInfoOutput struct {
	Body serverInfoDTO
}

func (s *Server) getServerInfo(ctx context.Context, in *struct{}) (*serverInfoOutput, error) {
	info, err := s.lib.ServerInfo(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return &serverInfoOutput{Body: toServerInfoDTO(info)}, nil
}

func (s *Server) registerHealth(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "getHealth", Method: http.MethodGet, Path: "/health",
		Summary: "Service health check", Tags: []string{"System"},
		Description: "Service health check. Returns status ok when the server is accepting requests.",
	}, s.getHealth)

	huma.Register(api, huma.Operation{
		OperationID: "getServerInfo", Method: http.MethodGet, Path: "/server-info",
		Summary: "Server information and library counters", Tags: []string{"System"},
		Description: "Server information and library counters, including the default archive page size.",
	}, s.getServerInfo)
}

// ---------- system status & cache ----------

type systemStatusOutput struct {
	Body systemStatusDTO
}

func (s *Server) getSystemStatus(ctx context.Context, in *struct{}) (*systemStatusOutput, error) {
	st, err := s.lib.SystemStatus(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return &systemStatusOutput{Body: toSystemStatusDTO(st)}, nil
}

type cacheClearInput struct {
	Body struct {
		Target string `json:"target" doc:"Cache to clear" enum:"pageThumbs,orphanThumbs"`
	}
}

type cacheClearOutput struct {
	Body cacheClearResultDTO
}

func cacheTargetInternal(public string) string {
	switch public {
	case "pageThumbs":
		return "page_thumbs"
	case "orphanThumbs":
		return "orphan_thumbs"
	default:
		return public
	}
}

func (s *Server) clearSystemCache(ctx context.Context, in *cacheClearInput) (*cacheClearOutput, error) {
	res, err := s.lib.ClearCache(ctx, cacheTargetInternal(in.Body.Target))
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &cacheClearOutput{}
	out.Body.Target = in.Body.Target
	out.Body.RemovedFiles = res.RemovedFiles
	out.Body.FreedBytes = res.FreedBytes
	out.Body.Success = res.Success
	return out, nil
}

// ---------- backup ----------

func (s *Server) downloadBackup(ctx context.Context, in *struct{}) (*huma.StreamResponse, error) {
	tmpDir, tmpPath, err := s.lib.CreateBackupTemp(ctx)
	if err != nil {
		return nil, serverProblem(err)
	}
	f, err := os.Open(tmpPath)
	if err != nil {
		_ = os.RemoveAll(tmpDir)
		return nil, serverProblem(err)
	}
	st, err := f.Stat()
	if err != nil {
		_ = f.Close()
		_ = os.RemoveAll(tmpDir)
		return nil, serverProblem(err)
	}
	filename := fmt.Sprintf("nana-backup-%s.db", time.Now().Format("20060102-150405"))
	return &huma.StreamResponse{Body: func(hctx huma.Context) {
		defer func() {
			// Close the file handle before deleting tmpDir (required on Windows).
			_ = f.Close()
			if rmErr := os.RemoveAll(tmpDir); rmErr != nil {
				slog.Warn("failed to remove backup temp dir", "dir", tmpDir, "error", rmErr)
			}
		}()
		_, w := humago.Unwrap(hctx)
		w.Header().Set("Content-Type", "application/vnd.sqlite3")
		w.Header().Set("Content-Disposition", contentDispositionAttachment(filename))
		w.Header().Set("Cache-Control", cacheControlNoStore)
		http.ServeContent(w, mustRequest(hctx), filename, st.ModTime(), f)
	}}, nil
}

func (s *Server) registerSystem(api huma.API) {
	const jsonMax = 1 << 20
	s.registerJobs(api)
	s.registerMissing(api)

	huma.Register(api, huma.Operation{
		OperationID: "getSystemStatus", Method: http.MethodGet, Path: "/system/status",
		Summary: "Library health and storage status", Tags: []string{"System"},
		Description: "Library health and storage status, including database and thumbnail cache sizes.",
	}, s.getSystemStatus)

	huma.Register(api, huma.Operation{
		OperationID: "clearSystemCache", Method: http.MethodPost, Path: "/system/cache/clear",
		Summary: "Clear thumbnail caches", Tags: []string{"System"},
		Description:  "Clear a thumbnail cache (pageThumbs or orphanThumbs) and report files removed and bytes freed.",
		MaxBodyBytes: jsonMax,
	}, s.clearSystemCache)

	huma.Register(api, huma.Operation{
		OperationID: "downloadBackup", Method: http.MethodGet, Path: "/system/backup",
		Summary: "Download a consistent SQLite database backup", Tags: []string{"System"},
		Description: "Download a consistent SQLite database backup produced via the online backup mechanism.",
		Responses:   downloadBinaryResponse("application/vnd.sqlite3", "SQLite backup file"),
	}, s.downloadBackup)
}
