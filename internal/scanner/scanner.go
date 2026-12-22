package scanner

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"nana/internal/archive"
	"nana/internal/jobs"
	"nana/internal/metadata"
	"nana/internal/store"
	"nana/internal/thumb"
)

const (
	scanBatchSize        = 200
	MissingPurgeAge      = 24 * time.Hour
	fsNotifyDebounce     = 2 * time.Second
	mountGuardMinRecords = 10
)

// ScanStats summarizes one library scan run.
type ScanStats struct {
	TotalFiles int `json:"total_files"`
	Skipped    int `json:"skipped"`
	Processed  int `json:"processed"`
	Missing    int `json:"missing"`
	Errors     int `json:"errors"`
}

// Scanner coordinates differential directory scans, single-file indexing, and optional fsnotify watching.
type Scanner struct {
	root         archive.ContentRoot
	store        *store.Store
	pool         *archive.Pool
	thumbs       *thumb.Manager
	extractor    *metadata.Extractor
	logger       *slog.Logger
	watchFS      bool
	scanInterval time.Duration
	workers      int

	scanMu   sync.Mutex
	running  atomic.Bool
	bgMu     sync.Mutex
	bgClosed bool
	bgCtx    context.Context
	bgCancel context.CancelFunc
	bgWG     sync.WaitGroup
}

// Options configures a Scanner instance.
type Options struct {
	ContentDir   string
	Store        *store.Store
	Pool         *archive.Pool
	Thumbs       *thumb.Manager
	Extractor    *metadata.Extractor
	Logger       *slog.Logger
	WatchFS      bool
	ScanInterval time.Duration
	Workers      int
}

// New creates a Scanner.
func New(opts Options) *Scanner {
	workers := opts.Workers
	if workers < 1 {
		workers = 2
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}
	bgCtx, bgCancel := context.WithCancel(context.Background())
	return &Scanner{
		root:         archive.NewContentRoot(opts.ContentDir),
		store:        opts.Store,
		pool:         opts.Pool,
		thumbs:       opts.Thumbs,
		extractor:    opts.Extractor,
		logger:       logger,
		watchFS:      opts.WatchFS,
		scanInterval: opts.ScanInterval,
		workers:      workers,
		bgCtx:        bgCtx,
		bgCancel:     bgCancel,
	}
}

// Root returns the configured content directory path resolver.
func (s *Scanner) Root() archive.ContentRoot {
	return s.root
}

// Close cancels all background scans and watchers and waits for them to exit cleanly.
func (s *Scanner) Close() {
	s.bgMu.Lock()
	s.bgClosed = true
	s.bgMu.Unlock()
	s.bgCancel()
	s.bgWG.Wait()
}

func (s *Scanner) launchBG(fn func(context.Context)) bool {
	s.bgMu.Lock()
	if s.bgClosed {
		s.bgMu.Unlock()
		return false
	}
	s.bgWG.Add(1)
	s.bgMu.Unlock()
	go func() {
		defer s.bgWG.Done()
		fn(s.bgCtx)
	}()
	return true
}

// IsRunning reports whether a scan is currently executing.
func (s *Scanner) IsRunning() bool {
	return s.running.Load()
}

// WatchFS reports whether realtime fsnotify watching is enabled.
func (s *Scanner) WatchFS() bool {
	return s.watchFS
}

// ScanInterval returns the configured periodic differential scan interval.
func (s *Scanner) ScanInterval() time.Duration {
	return s.scanInterval
}

// ScanOnce runs a differential scan over the content root.
func (s *Scanner) ScanOnce(ctx context.Context) (ScanStats, error) {
	return s.ScanWithProgress(ctx, nil)
}

func scanProgressNotes(phase string, totalFiles, skipped, processed, total, missing, errs int) map[string]any {
	return map[string]any{
		"phase":       phase,
		"total_files": totalFiles,
		"skipped":     skipped,
		"processed":   processed,
		"total":       total,
		"missing":     missing,
		"errors":      errs,
	}
}

// ScanWithProgress runs a differential scan and emits progress reports when report is non-nil.
func (s *Scanner) ScanWithProgress(ctx context.Context, report jobs.ReportFunc) (ScanStats, error) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	s.running.Store(true)
	defer s.running.Store(false)

	var stats ScanStats
	if ctx.Err() != nil {
		return stats, ctx.Err()
	}

	if report != nil {
		report(scanProgressNotes("walking", 0, 0, 0, 0, 0, 0), true)
	}

	if err := os.MkdirAll(s.root.AbsDir(), 0o755); err != nil {
		return stats, fmt.Errorf("ensure content dir: %w", err)
	}

	snapshots, err := s.store.LoadScanSnapshots(ctx)
	if err != nil {
		return stats, fmt.Errorf("load scan snapshots: %w", err)
	}
	snapByPath := make(map[string]store.ScanSnapshot, len(snapshots))
	activeCount := 0
	for _, snap := range snapshots {
		snapByPath[snap.RelPath] = snap
		if snap.MissingAt == 0 {
			activeCount++
		}
	}

	type candidate struct {
		absPath string
		relPath string
		size    int64
		mtimeNs int64
		ext     string
		isDir   bool
	}
	seenPaths := make(map[string]struct{}, len(snapshots))
	var failedDirPrefixes []string
	var toProcess []candidate

	walkErr := archive.WalkContentDir(ctx, s.root.AbsDir(), func(item archive.DiscoveredItem) error {
		stats.TotalFiles++
		seenPaths[item.RelPath] = struct{}{}

		if snap, exists := snapByPath[item.RelPath]; exists &&
			snap.MissingAt == 0 &&
			snap.FileSize == item.Size &&
			snap.FileMtimeNs == item.MtimeNs {
			stats.Skipped++
		} else {
			toProcess = append(toProcess, candidate{
				absPath: item.AbsPath,
				relPath: item.RelPath,
				size:    item.Size,
				mtimeNs: item.MtimeNs,
				ext:     item.Ext,
				isDir:   item.IsDir,
			})
		}

		if report != nil && stats.TotalFiles%100 == 0 {
			report(scanProgressNotes("walking", stats.TotalFiles, stats.Skipped, 0, len(toProcess), 0, stats.Errors), false)
		}
		return nil
	}, func(p string, err error) {
		s.logger.Warn("scan walk error", "path", p, "error", err)
		if rel, relErr := s.root.RelPath(p); relErr == nil && rel != "" {
			failedDirPrefixes = append(failedDirPrefixes, rel)
		}
		stats.Errors++
	})
	if walkErr != nil {
		return stats, walkErr
	}

	isUnderFailedDir := func(relPath string) bool {
		for _, prefix := range failedDirPrefixes {
			if relPath == prefix || strings.HasPrefix(relPath, prefix+"/") {
				return true
			}
		}
		return false
	}

	// Mount-drop safety guard: if many records existed but 0 files are visible now, do not mark missing.
	now := time.Now().Unix()
	if !(activeCount >= mountGuardMinRecords && stats.TotalFiles == 0) {
		var missingIDs []int64
		for _, snap := range snapshots {
			if snap.MissingAt == 0 {
				if _, ok := seenPaths[snap.RelPath]; !ok && !isUnderFailedDir(snap.RelPath) {
					missingIDs = append(missingIDs, snap.InternalID)
					if abs, err := s.root.AbsPath(snap.RelPath); err == nil {
						s.pool.Invalidate(abs)
					}
				}
			}
		}
		stats.Missing = len(missingIDs)
		if err := s.store.MarkMissing(ctx, missingIDs, now); err != nil {
			return stats, fmt.Errorf("mark missing: %w", err)
		}
	} else {
		s.logger.Warn("content directory appears empty while DB has archives; skipping missing check (possible unmounted volume)",
			"activeArchives", activeCount, "contentDir", s.root.Dir())
	}

	// Process new/changed archives in parallel with bounded channels to limit peak memory.
	if len(toProcess) > 0 {
		totalToProcess := len(toProcess)
		if report != nil {
			report(scanProgressNotes("processing", stats.TotalFiles, stats.Skipped, 0, totalToProcess, stats.Missing, stats.Errors), true)
		}

		workerCtx, workerCancel := context.WithCancel(ctx)
		defer workerCancel()

		jobsCh := make(chan candidate, max(s.workers*4, 16))
		go func() {
			defer close(jobsCh)
			for _, c := range toProcess {
				select {
				case jobsCh <- c:
				case <-workerCtx.Done():
					return
				}
			}
		}()

		resultsCh := make(chan store.UpsertScanInput, scanBatchSize)
		var errCount atomic.Int64
		var doneCount atomic.Int64
		var wg sync.WaitGroup
		numWorkers := min(s.workers, len(toProcess))
		for i := 0; i < numWorkers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for c := range jobsCh {
					if workerCtx.Err() != nil {
						return
					}
					var (
						info archive.CBZInfo
						err  error
					)
					if c.isDir {
						info, err = archive.InspectDir(c.absPath)
					} else {
						info, err = archive.InspectCBZ(c.absPath)
					}
					if err != nil {
						s.logger.Warn("inspect archive failed", "relpath", c.relPath, "isDir", c.isDir, "error", err)
						errCount.Add(1)
						if report != nil {
							report(scanProgressNotes("processing", stats.TotalFiles, stats.Skipped, int(doneCount.Load()), totalToProcess, stats.Missing, stats.Errors+int(errCount.Load())), false)
						}
						continue
					}
					s.pool.Invalidate(c.absPath)
					extRes := s.extractor.Extract(c.relPath)
					item := store.UpsertScanInput{
						RelPath:     c.relPath,
						Fingerprint: info.Fingerprint,
						FileSize:    info.FileSize,
						FileMtimeNs: info.FileMtimeNs,
						Title:       extRes.Title,
						Extension:   c.ext,
						PageCount:   int64(info.PageCount),
						AddedAt:     time.Unix(0, info.FileMtimeNs).Unix(),
						AutoTags:    extRes.Tags,
					}
					select {
					case resultsCh <- item:
						cur := doneCount.Add(1)
						if report != nil {
							report(scanProgressNotes("processing", stats.TotalFiles, stats.Skipped, int(cur), totalToProcess, stats.Missing, stats.Errors+int(errCount.Load())), false)
						}
					case <-workerCtx.Done():
						return
					}
				}
			}()
		}
		doneCh := make(chan struct{})
		go func() {
			wg.Wait()
			close(resultsCh)
			close(doneCh)
		}()

		batch := make([]store.UpsertScanInput, 0, scanBatchSize)
		var batchErr error
		for item := range resultsCh {
			if batchErr != nil {
				continue // drain resultsCh so workers never leak or block
			}
			batch = append(batch, item)
			if len(batch) >= scanBatchSize {
				if _, err := s.store.UpsertScannedBatch(ctx, batch); err != nil {
					batchErr = err
					workerCancel()
					continue
				}
				stats.Processed += len(batch)
				batch = batch[:0]
			}
		}
		<-doneCh
		if batchErr != nil {
			stats.Errors += int(errCount.Load())
			return stats, batchErr
		}
		if len(batch) > 0 && ctx.Err() == nil {
			if _, err := s.store.UpsertScannedBatch(ctx, batch); err != nil {
				stats.Errors += int(errCount.Load())
				return stats, err
			}
			stats.Processed += len(batch)
		}
		stats.Errors += int(errCount.Load())
		if ctx.Err() != nil {
			return stats, ctx.Err()
		}
	}

	if report != nil {
		report(scanProgressNotes("finalizing", stats.TotalFiles, stats.Skipped, stats.Processed, len(toProcess), stats.Missing, stats.Errors), true)
	}

	// Purge long-missing entries (older than 24h) and clean up orphaned thumbnails.
	cutoff := now - int64(MissingPurgeAge.Seconds())
	if purgedIDs, err := s.store.PurgeMissingOlderThan(ctx, cutoff); err != nil {
		s.logger.Warn("purge long-missing archives failed", "error", err)
	} else if len(purgedIDs) > 0 {
		for _, pubID := range purgedIDs {
			s.thumbs.RemoveArchiveThumbs(pubID)
		}
		s.logger.Info("purged long-missing archives", "count", len(purgedIDs))
	}

	if stats.Processed > 0 || stats.Missing > 0 {
		s.store.Optimize(ctx)
		s.store.ReleaseMemory(ctx)
	}
	return stats, nil
}

// ScanSingleFile registers or updates one newly uploaded/created CBZ immediately.
func (s *Scanner) ScanSingleFile(ctx context.Context, absPath string) (string, error) {
	rel, err := s.root.RelPath(absPath)
	if err != nil {
		return "", err
	}
	resolved, err := s.root.AbsPath(rel)
	if err != nil {
		return "", err
	}
	info, err := archive.InspectCBZ(resolved)
	if err != nil {
		return "", err
	}
	s.pool.Invalidate(resolved)
	extRes := s.extractor.Extract(rel)
	ids, err := s.store.UpsertScannedBatch(ctx, []store.UpsertScanInput{{
		RelPath:     rel,
		Fingerprint: info.Fingerprint,
		FileSize:    info.FileSize,
		FileMtimeNs: info.FileMtimeNs,
		Title:       extRes.Title,
		Extension:   strings.TrimPrefix(strings.ToLower(filepath.Ext(resolved)), "."),
		PageCount:   int64(info.PageCount),
		AddedAt:     time.Now().Unix(),
		AutoTags:    extRes.Tags,
	}})
	if err != nil {
		return "", err
	}
	return ids[0], nil
}

// StartBackground launches the initial scan, periodic differential scans, and optional fsnotify watcher.
func (s *Scanner) StartBackground(ctx context.Context) {
	if ctx != nil {
		s.launchBG(func(bgCtx context.Context) {
			select {
			case <-ctx.Done():
				s.bgCancel()
			case <-bgCtx.Done():
			}
		})
	}

	// 1. Startup differential scan.
	s.launchBG(func(bgCtx context.Context) {
		start := time.Now()
		s.logger.Info("initial scan starting",
			"contentDir", s.root.Dir(),
			"watchFS", s.watchFS,
			"scanInterval", s.scanInterval.String(),
			"workers", s.workers,
		)
		stats, err := s.ScanOnce(bgCtx)
		if err != nil && bgCtx.Err() == nil {
			s.logger.Error("initial scan failed", "error", err)
			return
		}
		if bgCtx.Err() != nil {
			return
		}
		s.logger.Info("initial scan complete",
			"duration", time.Since(start).Round(time.Millisecond),
			"total", stats.TotalFiles,
			"skipped", stats.Skipped,
			"processed", stats.Processed,
			"missing", stats.Missing,
			"errors", stats.Errors,
		)
	})

	// 2. Periodic differential scan.
	if s.scanInterval > 0 {
		s.launchBG(func(bgCtx context.Context) {
			ticker := time.NewTicker(s.scanInterval)
			defer ticker.Stop()
			for {
				select {
				case <-bgCtx.Done():
					return
				case <-ticker.C:
					stats, err := s.ScanOnce(bgCtx)
					if err != nil && bgCtx.Err() == nil {
						s.logger.Warn("periodic scan failed", "error", err)
						continue
					}
					if stats.Processed > 0 || stats.Missing > 0 {
						s.logger.Info("periodic scan updated library",
							"processed", stats.Processed,
							"missing", stats.Missing,
						)
					}
				}
			}
		})
	}

	// 3. Optional fsnotify watcher with debouncing.
	if s.watchFS {
		s.launchBG(func(bgCtx context.Context) {
			s.runFSWatcher(bgCtx)
		})
	}
}
