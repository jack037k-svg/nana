package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"sync"
	"syscall"
	"time"

	"nana/internal/api"
	"nana/internal/config"
	"nana/internal/httpgzip"
	"nana/internal/web"
)

func runServe(cfg config.Config, logger *slog.Logger) error {
	log := logger.With("component", "main")
	log.Info("nana starting",
		"port", cfg.Port,
		"contentDir", cfg.ContentDir,
		"dbPath", cfg.DBPath,
		"logLevel", cfg.LogLevel.String(),
	)
	deps, err := initRuntime(cfg, logger)
	if err != nil {
		return err
	}
	defer deps.close()

	deps.library.CleanupStaleTempFiles(24 * time.Hour)

	spaHandler, err := web.NewHandler(cfg.StaticDir)
	if err != nil {
		return fmt.Errorf("init web handler: %w", err)
	}

	apiServer := api.NewServer(deps.store, deps.pool, deps.thumbs, deps.library)
	apiServer.SetMaxUploadBytes(cfg.MaxUploadMB << 20)
	mux := http.NewServeMux()
	apiServer.Register(mux)
	mux.Handle("/", spaHandler)

	bgCtx, bgCancel := context.WithCancel(context.Background())
	var bgWG sync.WaitGroup
	defer func() {
		bgCancel()
		bgWG.Wait()
	}()

	if recovered, err := deps.store.FailStaleActiveJobs(bgCtx, "interrupted by server restart"); err != nil {
		log.Warn("failed to recover stale jobs", "error", err)
	} else if recovered > 0 {
		log.Info("recovered stale active jobs from previous session", "count", recovered)
	}
	deps.scanner.StartBackground(bgCtx)

	bgWG.Add(1)
	go func() {
		defer bgWG.Done()
		ticker := time.NewTicker(1 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-bgCtx.Done():
				return
			case <-ticker.C:
				deps.pool.EvictIdle()
			}
		}
	}()

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           withRecover(log, withSecurityHeaders(httpgzip.Handler(mux))),
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Info("nana standalone server starting",
			"port", cfg.Port,
			"contentDir", cfg.ContentDir,
			"dbPath", cfg.DBPath,
			"watchFS", cfg.WatchFS,
			"scanInterval", cfg.ScanInterval.String(),
			"workers", cfg.ThumbWorkers,
		)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	defer signal.Stop(stop)

	select {
	case err := <-errCh:
		return err
	case <-stop:
		log.Info("shutting down nana server")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	shutdownErr := srv.Shutdown(shutdownCtx)
	if shutdownErr != nil {
		// Terminate lingering active connections before closing deps (store/pool/thumbs).
		_ = srv.Close()
		return fmt.Errorf("graceful shutdown: %w", shutdownErr)
	}
	return nil
}

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func withRecover(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				log.Error("http handler panicked",
					"method", r.Method,
					"path", r.URL.Path,
					"panic", rec,
					"stack", string(debug.Stack()),
				)
				http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}
