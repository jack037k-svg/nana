package main

import (
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"strings"

	"nana/internal/config"
)

func main() {
	cfg := config.Load()
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "import-lrr":
			if err := runImportLRR(os.Args[2:], cfg, logger); err != nil {
				logger.Error("import-lrr failed", "error", err)
				os.Exit(1)
			}
			return
		case "test-rules":
			if err := runTestRules(os.Args[2:], cfg, os.Stdout); err != nil {
				fmt.Fprintf(os.Stderr, "test-rules failed: %v\n", err)
				os.Exit(1)
			}
			return
		case "serve":
			// Explicit serve subcommand.
		case "-h", "--help", "help":
			printUsage()
			return
		default:
			fmt.Fprintf(os.Stderr, "unknown command: %q\n\n", os.Args[1])
			printUsage()
			os.Exit(2)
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
  PORT                   HTTP port (default: 8080)
  NANA_CONTENT_DIR       Manga CBZ/folder directory (default: /content)
  NANA_DATA_DIR          SQLite DB & thumbnails directory (default: /data)
  NANA_DB_PATH           SQLite DB file path (default: <NANA_DATA_DIR>/nana.db)
  NANA_THUMB_DIR         Thumbnail cache directory (default: <NANA_DATA_DIR>/thumbs)
  NANA_RULES_PATH        Optional JSON path-metadata rules file
  NANA_STATIC_DIR        Optional static frontend dist directory (overrides embedded SPA)
  NANA_SCAN_INTERVAL     Periodic differential scan interval, e.g. 10m or 0 (default: 10m)
  NANA_WATCH_FS          Enable fsnotify realtime watch (default: true)
  NANA_THUMB_WORKERS     Concurrent thumbnail/scan workers (default: min(GOMAXPROCS, 4))
  NANA_PAGE_CACHE_MB     Max disk MB for on-demand page thumbnails (default: 512)
  NANA_ZIP_CACHE_ENTRIES Max open CBZ/ZIP handle LRU cache entries (default: 48)
  NANA_SQLITE_MAX_MEM_MB Per-connection SQLite memory cap in MB (default: 32, min: 16)
  NANA_SQLITE_READERS    SQLite read-only pool connections (default: 4, max: 16)
  NANA_ARCHIVES_PER_PAGE Default gallery page size (default: 100, range: 10-1000)
  NANA_MAX_UPLOAD_MB     Maximum upload file size in MB (default: 2048, min: 1)
  NANA_LOG_LEVEL         Log level: debug/info/warn/error (default: info)`)
}
