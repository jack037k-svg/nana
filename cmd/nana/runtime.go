package main

import (
	"fmt"
	"log/slog"
	"sync"
	"time"

	"nana/internal/archive"
	"nana/internal/config"
	"nana/internal/jobs"
	"nana/internal/library"
	"nana/internal/metadata"
	"nana/internal/scanner"
	"nana/internal/store"
	"nana/internal/thumb"
)

type runtimeDeps struct {
	store     *store.Store
	pool      *archive.Pool
	thumbs    *thumb.Manager
	extractor *metadata.Extractor
	jobs      *jobs.Runner
	scanner   *scanner.Scanner
	library   *library.Service

	closeOnce sync.Once
}

func initMigrateRuntime(cfg config.Config, logger *slog.Logger) (*runtimeDeps, error) {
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
	ext, err := metadata.LoadFromFile(cfg.RulesPath)
	if err != nil {
		pool.Close()
		_ = st.Close()
		return nil, fmt.Errorf("load metadata rules: %w", err)
	}

	sc := scanner.New(scanner.Options{
		ContentDir:   cfg.ContentDir,
		Store:        st,
		Pool:         pool,
		Extractor:    ext,
		Logger:       logger.With("component", "scanner"),
		WatchFS:      false,
		ScanInterval: 0,
		Workers:      cfg.ThumbWorkers,
	})

	return &runtimeDeps{
		store:     st,
		pool:      pool,
		extractor: ext,
		scanner:   sc,
	}, nil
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
	runner.SetLogger(logger.With("component", "jobs"))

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
	if d == nil {
		return
	}
	d.closeOnce.Do(func() {
		if d.jobs != nil {
			d.jobs.Close()
		}
		if d.scanner != nil {
			d.scanner.Close()
		}
		if d.thumbs != nil {
			d.thumbs.Close()
		}
		if d.pool != nil {
			d.pool.Close()
		}
		if d.store != nil {
			_ = d.store.Close()
		}
	})
}
