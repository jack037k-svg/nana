package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"nana/internal/api"
	"nana/internal/archive"
	"nana/internal/config"
	"nana/internal/httpgzip"
	"nana/internal/jobs"
	"nana/internal/library"
	"nana/internal/metadata"
	"nana/internal/migrate"
	"nana/internal/model"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
	"nana/internal/web"
)

func main() {
	cfg := config.Load()
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "import-lrr":
			if err := runImportLRR(os.Args[2:], cfg, logger); err != nil {
				logger.Error("import-lrr failed", "error", err)
				logPermissionHint(logger, err, cfg.DataDir, os.Getuid(), os.Getgid())
				os.Exit(1)
			}
			return
		case "test-rules":
			if err := runTestRules(os.Args[2:], cfg); err != nil {
				fmt.Fprintf(os.Stderr, "test-rules failed: %v\n", err)
				os.Exit(1)
			}
			return
		case "serve":
			// Explicit serve subcommand.
		case "-h", "--help", "help":
			printUsage()
			return
		}
	}

	if err := runServe(cfg, logger); err != nil {
		logger.Error("server exited with error", "error", err)
		logPermissionHint(logger, err, cfg.DataDir, os.Getuid(), os.Getgid())
		os.Exit(1)
	}
}

func isPermissionErr(err error) bool {
	if err == nil {
		return false
	}
	return errors.Is(err, fs.ErrPermission) || strings.Contains(strings.ToLower(err.Error()), "permission denied")
}

func logPermissionHint(logger *slog.Logger, err error, dataDir string, uid, gid int) {
	if !isPermissionErr(err) || uid < 0 {
		return
	}
	logger.Error("permission hint: ensure the mounted data/content directories are writable by this process (e.g. set `user: \"<uid>:<gid>\"` in compose.yml or adjust directory ownership)",
		"uid", uid,
		"gid", gid,
		"dataDir", dataDir,
	)
}

func printUsage() {
	fmt.Println(`nana - Standalone Go + SQLite Comic Reader

Usage:
  nana [serve]
  nana import-lrr --backup <backup.json> [--content <dir>] [--data <dir>] [--db <path>] [--rules <path>]
  nana test-rules [--rules <path>] [--path <relpath>] [--content <dir>] [--limit <n>]

Environment variables:
  PORT                  HTTP port (default: 8080)
  NANA_CONTENT_DIR      Manga CBZ directory (default: /content)
  NANA_DATA_DIR         SQLite DB & thumbnails directory (default: /data)
  NANA_DB_PATH          SQLite DB file path (default: <NANA_DATA_DIR>/nana.db)
  NANA_THUMB_DIR        Thumbnail cache directory (default: <NANA_DATA_DIR>/thumbs)
  NANA_RULES_PATH       Optional JSON path-metadata rules file
  NANA_SCAN_INTERVAL    Periodic differential scan interval, e.g. 10m or 0 (default: 10m)
  NANA_WATCH_FS         Enable fsnotify realtime watch (default: true)
  NANA_THUMB_WORKERS    Concurrent thumbnail/scan workers (default: min(GOMAXPROCS, 4))
  NANA_PAGE_CACHE_MB    Max disk MB for on-demand page thumbnails (default: 512)
  NANA_SQLITE_MAX_MEM_MB Per-connection SQLite memory cap in MB (default: 32)
  NANA_LOG_LEVEL        Log level: debug/info/warn/error (default: info)`)
}

type runtimeDeps struct {
	store     *store.Store
	pool      *archive.Pool
	thumbs    *thumb.Manager
	extractor *metadata.Extractor
	jobs      *jobs.Runner
	scanner   *scanner.Scanner
	library   *library.Service
}

func initRuntime(cfg config.Config, logger *slog.Logger) (*runtimeDeps, error) {
	st, err := store.Open(store.Options{
		DBPath:          cfg.DBPath,
		MaxMemoryMB:     cfg.SQLiteMaxMemMB,
		ReaderConns:     cfg.SQLiteReaders,
		ArchivesPerPage: cfg.ArchivesPerPage,
		Logger:          logger.With("component", "store"),
	})
	if err != nil {
		return nil, fmt.Errorf("open store: %w", err)
	}

	pool := archive.NewPool(cfg.ZipCacheEntries, 5*time.Minute)
	tm, err := thumb.NewManager(cfg.ThumbDir, cfg.ThumbWorkers, cfg.PageCacheMaxMB, pool)
	if err != nil {
		pool.Close()
		_ = st.Close()
		return nil, fmt.Errorf("init thumbnail manager: %w", err)
	}

	ext, err := metadata.LoadFromFile(cfg.RulesPath)
	if err != nil {
		tm.Close()
		pool.Close()
		_ = st.Close()
		return nil, fmt.Errorf("load metadata rules: %w", err)
	}

	runner := jobs.NewRunner(st)
	sc := scanner.New(scanner.Options{
		ContentDir:   cfg.ContentDir,
		Store:        st,
		Pool:         pool,
		Thumbs:       tm,
		Extractor:    ext,
		Logger:       logger.With("component", "scanner"),
		WatchFS:      cfg.WatchFS,
		ScanInterval: cfg.ScanInterval,
		Workers:      cfg.ThumbWorkers,
	})
	lib := library.New(library.Options{
		Root:      sc.Root(),
		Store:     st,
		Pool:      pool,
		Thumbs:    tm,
		Extractor: ext,
		Scanner:   sc,
		Jobs:      runner,
		Logger:    logger.With("component", "library"),
		Workers:   cfg.ThumbWorkers,
	})

	return &runtimeDeps{
		store:     st,
		pool:      pool,
		thumbs:    tm,
		extractor: ext,
		jobs:      runner,
		scanner:   sc,
		library:   lib,
	}, nil
}

func (d *runtimeDeps) close() {
	if d.jobs != nil {
		d.jobs.Close()
	}
	if d.scanner != nil {
		d.scanner.Close()
	}
	if d.thumbs != nil {
		d.thumbs.Close()
	}
	d.pool.Close()
	_ = d.store.Close()
}

func runImportLRR(args []string, cfg config.Config, logger *slog.Logger) error {
	fs := flag.NewFlagSet("import-lrr", flag.ContinueOnError)
	backupPath := fs.String("backup", "", "Path to LANraragi backup.json (required)")
	contentDir := fs.String("content", cfg.ContentDir, "Manga content directory")
	dataDir := fs.String("data", cfg.DataDir, "nana data directory")
	dbPath := fs.String("db", "", "SQLite DB file path (default: <data>/nana.db)")
	rulesPath := fs.String("rules", cfg.RulesPath, "Optional JSON path-metadata rules file")

	if err := fs.Parse(args); err != nil {
		return err
	}
	if *backupPath == "" {
		return errors.New("--backup <backup.json> is required")
	}
	cfg.ContentDir = *contentDir
	cfg.DataDir = *dataDir
	if *dbPath != "" {
		cfg.DBPath = *dbPath
	} else {
		cfg.DBPath = filepath.Join(cfg.DataDir, "nana.db")
	}
	cfg.ThumbDir = filepath.Join(cfg.DataDir, "thumbs")
	cfg.RulesPath = *rulesPath
	cfg.WatchFS = false
	cfg.ScanInterval = 0

	deps, err := initRuntime(cfg, logger)
	if err != nil {
		return err
	}
	defer deps.close()

	start := time.Now()
	logger.Info("starting LANraragi backup import", "backup", *backupPath, "contentDir", cfg.ContentDir, "db", cfg.DBPath)
	report, err := migrate.ImportLRRBackup(context.Background(), *backupPath, deps.store, deps.scanner)
	if err != nil {
		return err
	}
	logger.Info("import completed",
		"duration", time.Since(start).Round(time.Millisecond),
		"scannedFiles", report.ScannedFiles,
		"archivesMatched", report.ArchivesMatched,
		"archivesUnmatched", report.ArchivesUnmatched,
		"favoritesImported", report.FavoritesImported,
	)
	return nil
}

type multiStringFlag []string

func (m *multiStringFlag) String() string {
	return strings.Join(*m, ", ")
}

func (m *multiStringFlag) Set(v string) error {
	*m = append(*m, v)
	return nil
}

func runTestRules(args []string, cfg config.Config) error {
	flags := flag.NewFlagSet("test-rules", flag.ContinueOnError)
	rulesPath := flags.String("rules", cfg.RulesPath, "Path to rules.json (empty uses built-in defaults)")
	contentDir := flags.String("content", "", "Optional content directory to dry-run against real archive files")
	limit := flags.Int("limit", 0, "Max number of files to print when using --content (0 = unlimited)")
	var samplePaths multiStringFlag
	flags.Var(&samplePaths, "path", "Relative path to dry-run (repeatable)")

	if err := flags.Parse(args); err != nil {
		return err
	}
	samplePaths = append(samplePaths, flags.Args()...)

	rulesCfg, err := metadata.LoadConfigFromFile(*rulesPath)
	if err != nil {
		return err
	}
	ext, err := metadata.NewExtractor(rulesCfg)
	if err != nil {
		return err
	}

	sourceLabel := *rulesPath
	if strings.TrimSpace(sourceLabel) == "" {
		sourceLabel = "<built-in defaults>"
	}
	fmt.Printf("Validated rules: %s\n", sourceLabel)

	dryRunMode := len(samplePaths) > 0 || strings.TrimSpace(*contentDir) != ""
	if dryRunMode {
		for _, p := range samplePaths {
			res := ext.Extract(p)
			fmt.Printf("PATH:  %s\n  TITLE: %s\n  TAGS:  %s\n", p, res.Title, formatTagsOrNone(res.Tags))
		}
		if dir := strings.TrimSpace(*contentDir); dir != "" {
			count := 0
			walkErr := archive.WalkContentDir(context.Background(), dir, func(item archive.DiscoveredItem) error {
				res := ext.Extract(item.RelPath)
				fmt.Printf("PATH:  %s\n  TITLE: %s\n  TAGS:  %s\n", item.RelPath, res.Title, formatTagsOrNone(res.Tags))
				count++
				if *limit > 0 && count >= *limit {
					return filepath.SkipAll
				}
				return nil
			}, nil)
			if walkErr != nil {
				return fmt.Errorf("walk content dir %q: %w", dir, walkErr)
			}
			fmt.Printf("Dry-run checked %d archive(s) in %s\n", count, dir)
		}
		return nil
	}

	if len(rulesCfg.TestCases) == 0 {
		fmt.Println("OK: 0 embedded testCases (use --path or --content for dry-run)")
		return nil
	}

	results := ext.RunTestCases(rulesCfg.TestCases)
	failed := 0
	for _, r := range results {
		if r.Passed {
			fmt.Printf("[PASS] #%d %s -> title=%q tags=[%s]\n", r.Index+1, r.Path, r.GotTitle, strings.Join(r.GotTags, ", "))
			continue
		}
		failed++
		fmt.Printf("[FAIL] #%d %s\n", r.Index+1, r.Path)
		if r.TitleError {
			fmt.Printf("  title: got %q, want %q\n", r.GotTitle, r.WantTitle)
		}
		if len(r.MissingTags) > 0 {
			fmt.Printf("  missing tags: %s\n", strings.Join(r.MissingTags, ", "))
		}
		if len(r.ExtraTags) > 0 {
			fmt.Printf("  extra tags:   %s\n", strings.Join(r.ExtraTags, ", "))
		}
	}
	passed := len(results) - failed
	fmt.Printf("Summary: %d/%d passed\n", passed, len(results))
	if failed > 0 {
		return fmt.Errorf("%d test case(s) failed", failed)
	}
	return nil
}

func formatTagsOrNone(tags []model.Tag) string {
	if len(tags) == 0 {
		return "(none)"
	}
	return model.FormatTagsRaw(tags)
}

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

	spaHandler, err := web.NewHandler(cfg.StaticDir)
	if err != nil {
		return fmt.Errorf("init web handler: %w", err)
	}

	apiServer := api.NewServer(deps.store, deps.pool, deps.thumbs, deps.library)
	mux := http.NewServeMux()
	apiServer.Register(mux)
	mux.Handle("/", spaHandler)

	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()
	if recovered, err := deps.store.FailStaleActiveJobs(bgCtx, "interrupted by server restart"); err != nil {
		log.Warn("failed to recover stale jobs", "error", err)
	} else if recovered > 0 {
		log.Info("recovered stale active jobs from previous session", "count", recovered)
	}
	deps.scanner.StartBackground(bgCtx)

	// Periodically evict idle CBZ ZIP handles so FDs and central directories are freed promptly.
	go func() {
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
		Handler:           withSecurityHeaders(httpgzip.Handler(mux)),
		ReadHeaderTimeout: 15 * time.Second,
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

	select {
	case err := <-errCh:
		bgCancel()
		deps.jobs.Close()
		deps.scanner.Close()
		return err
	case <-stop:
		log.Info("shutting down nana server")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	shutdownErr := srv.Shutdown(shutdownCtx)
	// Stop all background jobs and scanner loops before closing the pool and SQLite store.
	bgCancel()
	deps.jobs.Close()
	deps.scanner.Close()
	if shutdownErr != nil {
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
