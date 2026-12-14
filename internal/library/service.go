package library

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"nana/internal/archive"
	"nana/internal/jobs"
	"nana/internal/metadata"
	"nana/internal/model"
	"nana/internal/scanner"
	"nana/internal/singleflight"
	"nana/internal/store"
	"nana/internal/thumb"
)

const (
	appName        = "nana"
	appMotd        = "Standalone Go + SQLite Comic Server"
	appVersion     = "2.0.0"
	appVersionName = "nana standalone"
)

// Options configures a library Service.
type Options struct {
	Root      archive.ContentRoot
	Store     *store.Store
	Pool      *archive.Pool
	Thumbs    *thumb.Manager
	Extractor *metadata.Extractor
	Scanner   *scanner.Scanner
	Jobs      *jobs.Runner
	Logger    *slog.Logger
	Workers   int
}

// Service orchestrates cross-subsystem library operations (upload, delete, missing purge,
// metadata extraction, background maintenance jobs, system status, and backups).
type Service struct {
	root      archive.ContentRoot
	store     *store.Store
	pool      *archive.Pool
	thumbs    *thumb.Manager
	extractor *metadata.Extractor
	scanner   *scanner.Scanner
	jobs      *jobs.Runner
	logger    *slog.Logger
	workers   int

	uploadMu sync.Mutex
	statusSF singleflight.Group[string, model.SystemStatus]
}

// New constructs a library Service.
func New(opts Options) *Service {
	workers := opts.Workers
	if workers < 1 {
		workers = 2
	}
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}
	root := opts.Root
	if root.Dir() == "" && opts.Scanner != nil {
		root = opts.Scanner.Root()
	}
	return &Service{
		root:      root,
		store:     opts.Store,
		pool:      opts.Pool,
		thumbs:    opts.Thumbs,
		extractor: opts.Extractor,
		scanner:   opts.Scanner,
		jobs:      opts.Jobs,
		logger:    logger,
		workers:   workers,
	}
}

// Root returns the content directory path resolver.
func (s *Service) Root() archive.ContentRoot {
	return s.root
}

// ServerInfo returns application metadata and library counters for GET /api/info.
func (s *Service) ServerInfo(ctx context.Context) (model.ServerInfo, error) {
	sum, err := s.store.GetLibrarySummary(ctx)
	if err != nil {
		return model.ServerInfo{}, err
	}
	return model.ServerInfo{
		Name:                 appName,
		Motd:                 appMotd,
		Version:              appVersion,
		VersionName:          appVersionName,
		TotalArchives:        sum.ActiveArchives,
		TotalPagesRead:       sum.TotalPagesRead,
		ServerTracksProgress: true,
		NoFunMode:            false,
		ArchivesPerPage:      s.store.ArchivesPerPage(),
	}, nil
}

// SystemStatus aggregates DB, thumbnail storage, scanner, and rule metrics via singleflight.
func (s *Service) SystemStatus(ctx context.Context) (model.SystemStatus, error) {
	return s.statusSF.Do("status", func() (model.SystemStatus, error) {
		qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()

		summary, err := s.store.GetLibrarySummary(qCtx)
		if err != nil {
			return model.SystemStatus{}, err
		}
		activeIDs, allIDs, err := s.store.ListPublicIDSets(qCtx)
		if err != nil {
			return model.SystemStatus{}, err
		}
		thumbStats := s.thumbs.StorageStats(activeIDs, allIDs)
		rulesCount := 0
		if s.extractor != nil {
			rulesCount = s.extractor.RuleCount()
		}
		return model.SystemStatus{
			TotalArchives:       summary.ActiveArchives,
			MissingArchives:     summary.MissingArchives,
			TotalPagesRead:      summary.TotalPagesRead,
			DBBytes:             s.store.DBSizeBytes(),
			CoversCount:         thumbStats.CoversCount,
			CoversBytes:         thumbStats.CoversBytes,
			MissingCoversCount:  thumbStats.MissingCoversCount,
			PageCacheCount:      thumbStats.PageCacheCount,
			PageCacheBytes:      thumbStats.PageCacheBytes,
			PageCacheLimitBytes: thumbStats.PageCacheLimitBytes,
			OrphanThumbsCount:   thumbStats.OrphanCount,
			OrphanThumbsBytes:   thumbStats.OrphanBytes,
			ScannerRunning:      s.scanner.IsRunning(),
			WatchFS:             s.scanner.WatchFS(),
			ScanIntervalSec:     int64(s.scanner.ScanInterval().Seconds()),
			RulesCount:          rulesCount,
		}, nil
	})
}

// DeleteArchive removes an archive from SQLite, deletes its file or folder images on disk,
// invalidates pool cache, and cleans up its thumbnails.
func (s *Service) DeleteArchive(ctx context.Context, publicID string) error {
	relPath, err := s.store.DeleteArchive(ctx, publicID)
	if err != nil {
		return err
	}
	if abs, err := s.root.AbsPath(relPath); err == nil {
		s.pool.Invalidate(abs)
		if st, statErr := os.Stat(abs); statErr == nil && st.IsDir() {
			if rmErr := archive.DeleteFolderImages(abs); rmErr != nil {
				s.logger.Warn("failed to delete folder images", "path", abs, "error", rmErr)
			}
		} else if rmErr := os.Remove(abs); rmErr != nil && !os.IsNotExist(rmErr) {
			s.logger.Warn("failed to delete archive file", "path", abs, "error", rmErr)
		}
	}
	s.thumbs.RemoveArchiveThumbs(publicID)
	return nil
}

// ExtractArchiveMetadata re-evaluates path rules on one archive and optionally persists the result.
func (s *Service) ExtractArchiveMetadata(ctx context.Context, publicID string, apply bool) (model.MetadataExtractPreview, error) {
	rec, err := s.store.GetArchiveRecord(ctx, publicID)
	if err != nil {
		return model.MetadataExtractPreview{}, err
	}
	extRes := s.extractor.Extract(rec.RelPath)
	rawTags := model.FormatTagsRaw(extRes.Tags)

	if apply {
		if err := s.store.ApplyAutoTagsBatch(ctx, []store.AutoRuleUpdate{{
			InternalID: rec.InternalID,
			Title:      extRes.Title,
			AutoTags:   extRes.Tags,
		}}); err != nil {
			return model.MetadataExtractPreview{}, err
		}
	}

	return model.MetadataExtractPreview{
		Title:   extRes.Title,
		TagsRaw: rawTags,
		Tags:    extRes.Tags,
		RelPath: rec.RelPath,
		NewTags: rawTags,
		Matched: extRes.Matched,
	}, nil
}

// ListMissing returns all soft-deleted missing archives with their auto-purge timestamps.
func (s *Service) ListMissing(ctx context.Context) ([]model.MissingArchive, error) {
	recs, err := s.store.ListMissingRecords(ctx)
	if err != nil {
		return nil, err
	}
	purgeAgeSec := int64(scanner.MissingPurgeAge.Seconds())
	items := make([]model.MissingArchive, 0, len(recs))
	for _, rec := range recs {
		items = append(items, model.MissingArchive{
			ID:           rec.PublicID,
			Title:        rec.Title,
			RelPath:      rec.RelPath,
			FileSize:     rec.FileSize,
			PageCount:    rec.PageCount,
			MissingSince: rec.MissingAt,
			AutoPurgeAt:  rec.MissingAt + purgeAgeSec,
		})
	}
	return items, nil
}

// PurgeMissingByIDs permanently deletes specific missing archives and removes their thumbnails.
func (s *Service) PurgeMissingByIDs(ctx context.Context, ids []string) (int, error) {
	purged, err := s.store.PurgeMissingByIDs(ctx, ids)
	if err != nil {
		return 0, err
	}
	for _, pubID := range purged {
		s.thumbs.RemoveArchiveThumbs(pubID)
	}
	return len(purged), nil
}

// PurgeAllMissing permanently deletes all missing archives and removes their thumbnails.
func (s *Service) PurgeAllMissing(ctx context.Context) (int, error) {
	purged, err := s.store.PurgeAllMissing(ctx)
	if err != nil {
		return 0, err
	}
	for _, pubID := range purged {
		s.thumbs.RemoveArchiveThumbs(pubID)
	}
	return len(purged), nil
}

// ClearCache clears the requested thumbnail cache target ("page_thumbs" or "orphan_thumbs").
func (s *Service) ClearCache(ctx context.Context, target string) (model.CacheClearResult, error) {
	target = strings.TrimSpace(target)
	switch target {
	case "page_thumbs":
		removed, freed, err := s.thumbs.ClearPageCache()
		if err != nil {
			return model.CacheClearResult{}, err
		}
		return model.CacheClearResult{
			Target:       target,
			RemovedFiles: removed,
			FreedBytes:   freed,
			Success:      1,
		}, nil
	case "orphan_thumbs":
		_, allIDs, err := s.store.ListPublicIDSets(ctx)
		if err != nil {
			return model.CacheClearResult{}, err
		}
		removed, freed, err := s.thumbs.PruneOrphanThumbs(allIDs)
		if err != nil {
			return model.CacheClearResult{}, err
		}
		return model.CacheClearResult{
			Target:       target,
			RemovedFiles: removed,
			FreedBytes:   freed,
			Success:      1,
		}, nil
	default:
		return model.CacheClearResult{}, fmt.Errorf("%w: invalid cache target", store.ErrInvalidInput)
	}
}

// CreateBackupTemp creates a consistent online SQLite backup in a temporary directory.
// The caller must remove tmpDir when finished streaming the file.
func (s *Service) CreateBackupTemp(ctx context.Context) (tmpDir, dbPath string, err error) {
	tmpDir, err = os.MkdirTemp("", "nana-backup-*")
	if err != nil {
		return "", "", fmt.Errorf("create backup temp dir: %w", err)
	}
	dbPath = filepath.Join(tmpDir, "backup.db")
	if err := s.store.BackupTo(ctx, dbPath); err != nil {
		_ = os.RemoveAll(tmpDir)
		return "", "", fmt.Errorf("backup failed: %w", err)
	}
	return tmpDir, dbPath, nil
}
