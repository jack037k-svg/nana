package scanner

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fsnotify/fsnotify"

	"nana/internal/archive"
	"nana/internal/metadata"
	"nana/internal/store"
	"nana/internal/thumb"
)

const (
	scanBatchSize        = 200
	missingPurgeAge      = 24 * time.Hour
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

// Scanner coordinates differential directory scans, fsnotify watching, and background jobs.
type Scanner struct {
	contentDir    string
	absContentDir string
	store         *store.Store
	pool          *archive.Pool
	thumbs        *thumb.Manager
	extractor     *metadata.Extractor
	logger        *slog.Logger
	watchFS       bool
	scanInterval  time.Duration
	workers       int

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
	absRoot, err := filepath.Abs(opts.ContentDir)
	if err != nil {
		absRoot = filepath.Clean(opts.ContentDir)
	}
	bgCtx, bgCancel := context.WithCancel(context.Background())
	return &Scanner{
		contentDir:    opts.ContentDir,
		absContentDir: absRoot,
		store:         opts.Store,
		pool:          opts.Pool,
		thumbs:        opts.Thumbs,
		extractor:     opts.Extractor,
		logger:        logger,
		watchFS:       opts.WatchFS,
		scanInterval:  opts.ScanInterval,
		workers:       workers,
		bgCtx:         bgCtx,
		bgCancel:      bgCancel,
	}
}

// Close cancels all background scans, watchers, and queued jobs and waits for them to exit cleanly.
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

// Extractor returns the active path metadata extractor.
func (s *Scanner) Extractor() *metadata.Extractor {
	return s.extractor
}

// ContentDir returns the root manga content directory.
func (s *Scanner) ContentDir() string {
	return s.contentDir
}

// AbsPath resolves a stored relative slash path to an absolute OS path inside ContentDir.
func (s *Scanner) AbsPath(relPath string) (string, error) {
	cleaned := filepath.Clean(filepath.FromSlash(relPath))
	if cleaned == "." || strings.HasPrefix(cleaned, "..") || filepath.IsAbs(cleaned) {
		return "", fmt.Errorf("invalid relative archive path: %q", relPath)
	}
	full := filepath.Join(s.absContentDir, cleaned)
	relCheck, err := filepath.Rel(s.absContentDir, full)
	if err != nil || strings.HasPrefix(relCheck, "..") {
		return "", fmt.Errorf("archive path escapes content dir: %q", relPath)
	}
	return full, nil
}

// ScanOnce runs a differential scan over ContentDir.
func (s *Scanner) ScanOnce(ctx context.Context) (ScanStats, error) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	s.running.Store(true)
	defer s.running.Store(false)

	var stats ScanStats

	if err := os.MkdirAll(s.contentDir, 0o755); err != nil {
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
	}
	seenPaths := make(map[string]struct{}, len(snapshots))
	var toProcess []candidate

	walkErr := filepath.WalkDir(s.contentDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			s.logger.Warn("scan walk error", "path", p, "error", err)
			stats.Errors++
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		if d.IsDir() {
			name := d.Name()
			if p != s.contentDir && strings.HasPrefix(name, ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if !archive.IsSupportedArchiveExt(d.Name()) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			stats.Errors++
			return nil
		}
		relOS, err := filepath.Rel(s.contentDir, p)
		if err != nil {
			stats.Errors++
			return nil
		}
		rel := filepath.ToSlash(relOS)
		stats.TotalFiles++
		seenPaths[rel] = struct{}{}

		if snap, exists := snapByPath[rel]; exists &&
			snap.MissingAt == 0 &&
			snap.FileSize == info.Size() &&
			snap.FileMtimeNs == info.ModTime().UnixNano() {
			stats.Skipped++
			return nil
		}

		ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(d.Name())), ".")
		toProcess = append(toProcess, candidate{
			absPath: p,
			relPath: rel,
			size:    info.Size(),
			mtimeNs: info.ModTime().UnixNano(),
			ext:     ext,
		})
		return nil
	})
	if walkErr != nil {
		return stats, walkErr
	}

	// Mount-drop safety guard: if many records existed but 0 files are visible now, do not mark missing.
	now := time.Now().Unix()
	if !(activeCount >= mountGuardMinRecords && stats.TotalFiles == 0) {
		var missingIDs []int64
		for _, snap := range snapshots {
			if snap.MissingAt == 0 {
				if _, ok := seenPaths[snap.RelPath]; !ok {
					missingIDs = append(missingIDs, snap.InternalID)
					if abs, err := s.AbsPath(snap.RelPath); err == nil {
						s.pool.Invalidate(abs)
					}
				}
			}
		}
		stats.Missing = len(missingIDs)
		// Mark missing BEFORE upserting new files so moves/renames match by fingerprint in the same scan.
		if err := s.store.MarkMissing(ctx, missingIDs, now); err != nil {
			return stats, fmt.Errorf("mark missing: %w", err)
		}
	} else {
		s.logger.Warn("content directory appears empty while DB has archives; skipping missing check (possible unmounted volume)",
			"activeArchives", activeCount, "contentDir", s.contentDir)
	}

	// Process new/changed CBZ files in parallel with bounded channels to limit peak memory.
	if len(toProcess) > 0 {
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
					info, err := archive.InspectCBZ(c.absPath)
					if err != nil {
						s.logger.Warn("inspect cbz failed", "relpath", c.relPath, "error", err)
						errCount.Add(1)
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
					case <-workerCtx.Done():
						return
					}
				}
			}()
		}
		go func() {
			wg.Wait()
			close(resultsCh)
		}()

		batch := make([]store.UpsertScanInput, 0, scanBatchSize)
		for item := range resultsCh {
			batch = append(batch, item)
			if len(batch) >= scanBatchSize {
				if _, err := s.store.UpsertScannedBatch(ctx, batch); err != nil {
					workerCancel()
					return stats, err
				}
				stats.Processed += len(batch)
				batch = batch[:0]
			}
		}
		if len(batch) > 0 {
			if _, err := s.store.UpsertScannedBatch(ctx, batch); err != nil {
				workerCancel()
				return stats, err
			}
			stats.Processed += len(batch)
		}
		stats.Errors += int(errCount.Load())
	}

	// Purge long-missing entries (older than 24h) and clean up orphaned thumbnails.
	cutoff := now - int64(missingPurgeAge.Seconds())
	if purgedIDs, err := s.store.PurgeMissingOlderThan(ctx, cutoff); err == nil && len(purgedIDs) > 0 {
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
	relOS, err := filepath.Rel(s.contentDir, absPath)
	if err != nil {
		return "", err
	}
	rel := filepath.ToSlash(relOS)
	info, err := archive.InspectCBZ(absPath)
	if err != nil {
		return "", err
	}
	s.pool.Invalidate(absPath)
	extRes := s.extractor.Extract(rel)
	ids, err := s.store.UpsertScannedBatch(ctx, []store.UpsertScanInput{{
		RelPath:     rel,
		Fingerprint: info.Fingerprint,
		FileSize:    info.FileSize,
		FileMtimeNs: info.FileMtimeNs,
		Title:       extRes.Title,
		Extension:   strings.TrimPrefix(strings.ToLower(filepath.Ext(absPath)), "."),
		PageCount:   int64(info.PageCount),
		AddedAt:     time.Now().Unix(),
		AutoTags:    extRes.Tags,
	}})
	if err != nil {
		return "", err
	}
	return ids[0], nil
}

// ReapplyRules re-evaluates path metadata rules on all active archives without touching manual titles or manual/suppressed tags.
func (s *Scanner) ReapplyRules(ctx context.Context) (int, error) {
	recs, err := s.store.ListAllActiveRecords(ctx)
	if err != nil {
		return 0, err
	}
	batch := make([]store.AutoRuleUpdate, 0, scanBatchSize)
	updated := 0
	for _, rec := range recs {
		if ctx.Err() != nil {
			return updated, ctx.Err()
		}
		extRes := s.extractor.Extract(rec.RelPath)
		batch = append(batch, store.AutoRuleUpdate{
			InternalID: rec.InternalID,
			Title:      extRes.Title,
			AutoTags:   extRes.Tags,
		})
		if len(batch) >= scanBatchSize {
			if err := s.store.ApplyAutoTagsBatch(ctx, batch); err != nil {
				return updated, err
			}
			updated += len(batch)
			batch = batch[:0]
		}
	}
	if len(batch) > 0 {
		if err := s.store.ApplyAutoTagsBatch(ctx, batch); err != nil {
			return updated, err
		}
		updated += len(batch)
	}
	return updated, nil
}

// QueueScan runs ScanOnce asynchronously and tracks status in SQLite jobs table.
func (s *Scanner) QueueScan(ctx context.Context) (int64, error) {
	jobID, err := s.store.CreateJob(ctx, "library_scan")
	if err != nil {
		return 0, err
	}
	if !s.launchBG(func(bgCtx context.Context) {
		stats, err := s.ScanOnce(bgCtx)
		if err != nil {
			if bgCtx.Err() == nil {
				_ = s.store.UpdateJob(bgCtx, jobID, "failed", nil, err.Error())
			}
			return
		}
		_ = s.store.UpdateJob(bgCtx, jobID, "finished", map[string]any{
			"total_files": stats.TotalFiles,
			"skipped":     stats.Skipped,
			"processed":   stats.Processed,
			"missing":     stats.Missing,
			"errors":      stats.Errors,
		}, "")
	}) {
		return 0, context.Canceled
	}
	return jobID, nil
}

// QueueReapplyRules runs ReapplyRules asynchronously.
func (s *Scanner) QueueReapplyRules(ctx context.Context) (int64, error) {
	jobID, err := s.store.CreateJob(ctx, "reapply_path_rules")
	if err != nil {
		return 0, err
	}
	if !s.launchBG(func(bgCtx context.Context) {
		n, err := s.ReapplyRules(bgCtx)
		if err != nil {
			if bgCtx.Err() == nil {
				_ = s.store.UpdateJob(bgCtx, jobID, "failed", nil, err.Error())
			}
			return
		}
		_ = s.store.UpdateJob(bgCtx, jobID, "finished", map[string]any{"updated": n}, "")
	}) {
		return 0, context.Canceled
	}
	return jobID, nil
}

// QueueRegenThumbs generates missing (or all when force=true) cover thumbnails asynchronously
// and persists generated thumb hashes in batches.
func (s *Scanner) QueueRegenThumbs(ctx context.Context, force bool) (int64, error) {
	jobID, err := s.store.CreateJob(ctx, "regen_thumbs")
	if err != nil {
		return 0, err
	}
	if !s.launchBG(func(bgCtx context.Context) {
		recs, err := s.store.ListAllActiveRecords(bgCtx)
		if err != nil {
			if bgCtx.Err() == nil {
				_ = s.store.UpdateJob(bgCtx, jobID, "failed", nil, err.Error())
			}
			return
		}

		var targets []store.ArchiveRecord
		for _, r := range recs {
			if force || !s.thumbs.CoverExists(r.PublicID) {
				targets = append(targets, r)
			}
		}

		var done, failed atomic.Int64
		total := len(targets)
		if total > 0 {
			ch := make(chan store.ArchiveRecord, max(s.workers*4, 16))
			go func() {
				defer close(ch)
				for _, r := range targets {
					select {
					case ch <- r:
					case <-bgCtx.Done():
						return
					}
				}
			}()

			const thumbUpdateBatch = 50
			updatesCh := make(chan store.ThumbnailUpdate, thumbUpdateBatch)
			var wg sync.WaitGroup
			numWorkers := min(s.workers, total)
			for i := 0; i < numWorkers; i++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					for rec := range ch {
						if bgCtx.Err() != nil {
							return
						}
						abs, err := s.AbsPath(rec.RelPath)
						if err != nil {
							failed.Add(1)
							continue
						}
						_, hash, err := s.thumbs.EnsureCover(bgCtx, rec.PublicID, abs, rec.ThumbPage, force, true)
						if err != nil {
							if bgCtx.Err() == nil {
								s.logger.Warn("regen thumb failed", "id", rec.PublicID, "error", err)
							}
							failed.Add(1)
							continue
						}
						if hash != "" {
							select {
							case updatesCh <- store.ThumbnailUpdate{
								PublicID:  rec.PublicID,
								Page:      rec.ThumbPage,
								ThumbHash: hash,
							}:
							case <-bgCtx.Done():
								return
							}
						}
						n := done.Add(1)
						if n%50 == 0 && bgCtx.Err() == nil {
							_ = s.store.UpdateJob(bgCtx, jobID, "active", map[string]any{
								"processed": n,
								"total":     total,
								"failed":    failed.Load(),
							}, "")
						}
					}
				}()
			}
			go func() {
				wg.Wait()
				close(updatesCh)
			}()

			batch := make([]store.ThumbnailUpdate, 0, thumbUpdateBatch)
			for upd := range updatesCh {
				batch = append(batch, upd)
				if len(batch) >= thumbUpdateBatch {
					_ = s.store.UpdateThumbnailPagesBatch(bgCtx, batch)
					batch = batch[:0]
				}
			}
			if len(batch) > 0 && bgCtx.Err() == nil {
				_ = s.store.UpdateThumbnailPagesBatch(bgCtx, batch)
			}
		}

		// Return idle Go heap spans accumulated by batch thumbnail decoding back to the OS.
		if s.thumbs != nil {
			s.thumbs.ReleaseMemory()
		}

		if bgCtx.Err() == nil {
			_ = s.store.UpdateJob(bgCtx, jobID, "finished", map[string]any{
				"processed": done.Load(),
				"total":     total,
				"failed":    failed.Load(),
			}, "")
		}
	}) {
		return 0, context.Canceled
	}
	return jobID, nil
}

// StartBackground launches the initial scan, periodic differential scans, and optional fsnotify watcher.
func (s *Scanner) StartBackground(ctx context.Context) {
	// Propagate external cancellation into Scanner's internal lifecycle context.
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

func (s *Scanner) runFSWatcher(ctx context.Context) {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		s.logger.Warn("fsnotify unavailable; falling back to periodic scan", "error", err)
		return
	}
	defer watcher.Close()

	addDirTree := func(root string) {
		_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil || !d.IsDir() {
				return nil
			}
			if p != root && strings.HasPrefix(d.Name(), ".") {
				return filepath.SkipDir
			}
			if addErr := watcher.Add(p); addErr != nil {
				s.logger.Warn("fsnotify watch limit or error", "dir", p, "error", addErr)
			}
			return nil
		})
	}

	if err := os.MkdirAll(s.contentDir, 0o755); err == nil {
		addDirTree(s.contentDir)
	}

	var (
		debounce  *time.Timer
		debounceC <-chan time.Time
	)
	triggerScan := func() {
		if debounce == nil {
			debounce = time.NewTimer(fsNotifyDebounce)
			debounceC = debounce.C
			return
		}
		if !debounce.Stop() {
			select {
			case <-debounce.C:
			default:
			}
		}
		debounce.Reset(fsNotifyDebounce)
		debounceC = debounce.C
	}
	defer func() {
		if debounce != nil {
			debounce.Stop()
		}
	}()

	for {
		select {
		case <-ctx.Done():
			return
		case <-debounceC:
			debounceC = nil
			if ctx.Err() != nil {
				return
			}
			stats, err := s.ScanOnce(ctx)
			if err != nil && ctx.Err() == nil {
				s.logger.Warn("fsnotify-triggered scan failed", "error", err)
				continue
			}
			if stats.Processed > 0 || stats.Missing > 0 {
				s.logger.Info("fsnotify scan applied", "processed", stats.Processed, "missing", stats.Missing)
			}
		case ev, ok := <-watcher.Events:
			if !ok {
				return
			}
			if ev.Has(fsnotify.Create) {
				if info, err := os.Stat(ev.Name); err == nil && info.IsDir() {
					addDirTree(ev.Name)
					triggerScan()
					continue
				}
			}
			if archive.IsSupportedArchiveExt(ev.Name) || ev.Has(fsnotify.Remove) || ev.Has(fsnotify.Rename) {
				triggerScan()
			}
		case err, ok := <-watcher.Errors:
			if !ok {
				return
			}
			s.logger.Warn("fsnotify error", "error", err)
		}
	}
}
