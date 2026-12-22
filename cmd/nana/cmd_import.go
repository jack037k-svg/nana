package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"nana/internal/config"
	"nana/internal/migrate"
)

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

	setFlags := make(map[string]bool)
	fs.Visit(func(f *flag.Flag) {
		setFlags[f.Name] = true
	})

	if setFlags["content"] {
		cfg.ContentDir = *contentDir
	}
	if setFlags["data"] {
		cfg.DataDir = *dataDir
	}
	switch {
	case setFlags["db"] && *dbPath != "":
		cfg.DBPath = *dbPath
	case setFlags["data"] && strings.TrimSpace(os.Getenv("NANA_DB_PATH")) == "":
		cfg.DBPath = filepath.Join(cfg.DataDir, "nana.db")
	}
	if setFlags["data"] && strings.TrimSpace(os.Getenv("NANA_THUMB_DIR")) == "" {
		cfg.ThumbDir = filepath.Join(cfg.DataDir, "thumbs")
	}
	if setFlags["rules"] {
		cfg.RulesPath = *rulesPath
	} else if cfg.RulesPath == "" {
		candidate := filepath.Join(cfg.DataDir, "rules.json")
		if _, err := os.Stat(candidate); err == nil {
			cfg.RulesPath = candidate
		}
	}
	cfg.WatchFS = false
	cfg.ScanInterval = 0

	deps, err := initMigrateRuntime(cfg, logger)
	if err != nil {
		logPermissionHint(logger, err, cfg.DataDir, os.Getuid(), os.Getgid())
		return err
	}
	defer deps.close()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	start := time.Now()
	logger.Info("starting LANraragi backup import", "backup", *backupPath, "contentDir", cfg.ContentDir, "db", cfg.DBPath, "rules", cfg.RulesPath)
	report, err := migrate.ImportLRRBackup(ctx, *backupPath, deps.store, deps.scanner)
	if err != nil {
		logPermissionHint(logger, err, cfg.DataDir, os.Getuid(), os.Getgid())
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
