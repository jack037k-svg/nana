package library

import (
	"context"
	"sync"
	"sync/atomic"

	"nana/internal/jobs"
	"nana/internal/store"
)

const (
	ruleBatchSize           = 200
	maxThumbFailureDetails  = 50
)

type thumbFailure struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Path  string `json:"path"`
	Page  int    `json:"page"`
	Error string `json:"error"`
}

// CancelJob signals cancellation for a currently running tracked job.
func (s *Service) CancelJob(jobID int64) bool {
	return s.jobs.Cancel(jobID)
}

// QueueScan queues a differential library scan job, deduplicating concurrent requests.
func (s *Service) QueueScan(ctx context.Context) (int64, bool, error) {
	return s.jobs.Start(ctx, "library_scan", map[string]any{"phase": "walking"}, func(
		jobCtx context.Context,
		_ context.Context,
		report jobs.ReportFunc,
	) (map[string]any, error) {
		stats, err := s.scanner.ScanWithProgress(jobCtx, report)
		notes := map[string]any{
			"total_files": stats.TotalFiles,
			"skipped":     stats.Skipped,
			"processed":   stats.Processed,
			"missing":     stats.Missing,
			"errors":      stats.Errors,
		}
		return notes, err
	})
}

// QueueReapplyRules queues path-rule reapplication across all active archives.
func (s *Service) QueueReapplyRules(ctx context.Context) (int64, bool, error) {
	return s.jobs.Start(ctx, "reapply_path_rules", map[string]any{"phase": "processing"}, func(
		jobCtx context.Context,
		_ context.Context,
		report jobs.ReportFunc,
	) (map[string]any, error) {
		updated, total, err := s.reapplyRulesWithProgress(jobCtx, report)
		notes := map[string]any{
			"updated":   updated,
			"processed": updated,
			"total":     total,
		}
		return notes, err
	})
}

func (s *Service) reapplyRulesWithProgress(ctx context.Context, report jobs.ReportFunc) (int, int, error) {
	recs, err := s.store.ListActiveRuleTargets(ctx)
	if err != nil {
		return 0, 0, err
	}
	total := len(recs)
	if report != nil {
		report(map[string]any{
			"phase":     "processing",
			"processed": 0,
			"total":     total,
		}, true)
	}
	batch := make([]store.AutoRuleUpdate, 0, ruleBatchSize)
	processed := 0
	updated := 0
	for _, rec := range recs {
		if ctx.Err() != nil {
			return updated, total, ctx.Err()
		}
		extRes := s.extractor.Extract(rec.RelPath)
		batch = append(batch, store.AutoRuleUpdate{
			InternalID: rec.InternalID,
			Title:      extRes.Title,
			AutoTags:   extRes.Tags,
		})
		if len(batch) >= ruleBatchSize {
			changed, err := s.store.ApplyAutoTagsBatch(ctx, batch)
			if err != nil {
				return updated, total, err
			}
			updated += changed
			processed += len(batch)
			batch = batch[:0]
			if report != nil {
				report(map[string]any{
					"phase":     "processing",
					"processed": processed,
					"updated":   updated,
					"total":     total,
				}, false)
			}
		}
	}
	if len(batch) > 0 && ctx.Err() == nil {
		changed, err := s.store.ApplyAutoTagsBatch(ctx, batch)
		if err != nil {
			return updated, total, err
		}
		updated += changed
	}
	if ctx.Err() != nil {
		return updated, total, ctx.Err()
	}
	return updated, total, nil
}

func regenProgressNotes(phase string, processed, total, failed int64, force bool) map[string]any {
	notes := map[string]any{
		"processed": processed,
		"total":     total,
		"failed":    failed,
		"force":     force,
	}
	if phase != "" {
		notes["phase"] = phase
	}
	return notes
}

// QueueRegenThumbs queues cover thumbnail regeneration (missing-only or forced full rebuild).
func (s *Service) QueueRegenThumbs(ctx context.Context, force bool) (int64, bool, error) {
	return s.jobs.Start(ctx, "regen_thumbs", map[string]any{"phase": "scanning", "force": force}, func(
		jobCtx context.Context,
		writeCtx context.Context,
		report jobs.ReportFunc,
	) (map[string]any, error) {
		recs, err := s.store.ListActiveThumbTargets(jobCtx)
		if err != nil {
			return map[string]any{"force": force}, err
		}

		var targets []store.ActiveThumbTarget
		for _, r := range recs {
			if jobCtx.Err() != nil {
				break
			}
			if force || !s.thumbs.CoverExists(r.PublicID) {
				targets = append(targets, r)
			}
		}

		var done, failed atomic.Int64
		var failMu sync.Mutex
		var failures []thumbFailure
		recordFailure := func(rec store.ActiveThumbTarget, page int, err error) {
			s.logger.Warn("regen thumb failed",
				"id", rec.PublicID,
				"path", rec.RelPath,
				"title", rec.Title,
				"page", page,
				"error", err,
			)
			failMu.Lock()
			if len(failures) < maxThumbFailureDetails {
				failures = append(failures, thumbFailure{
					ID:    rec.PublicID,
					Title: rec.Title,
					Path:  rec.RelPath,
					Page:  page,
					Error: err.Error(),
				})
			}
			failMu.Unlock()
		}

		total := int64(len(targets))
		report(regenProgressNotes("processing", 0, total, 0, force), true)

		if total > 0 && jobCtx.Err() == nil {
			ch := make(chan store.ActiveThumbTarget, max(s.workers*4, 16))
			go func() {
				defer close(ch)
				for _, r := range targets {
					select {
					case ch <- r:
					case <-jobCtx.Done():
						return
					}
				}
			}()

			const thumbUpdateBatch = 50
			updatesCh := make(chan store.ThumbnailUpdate, thumbUpdateBatch)
			var wg sync.WaitGroup
			numWorkers := min(s.workers, len(targets))
			for i := 0; i < numWorkers; i++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					for rec := range ch {
						if jobCtx.Err() != nil {
							return
						}
						coverPage := rec.ThumbPage
						if coverPage < 1 {
							coverPage = 1
						}
						abs, err := s.root.AbsPath(rec.RelPath)
						if err != nil {
							if jobCtx.Err() == nil && writeCtx.Err() == nil {
								recordFailure(rec, coverPage, err)
							}
							f := failed.Add(1)
							report(regenProgressNotes("processing", done.Load(), total, f, force), false)
							continue
						}
						_, hash, err := s.thumbs.EnsureCover(jobCtx, rec.PublicID, abs, coverPage, force)
						if err != nil {
							if jobCtx.Err() == nil && writeCtx.Err() == nil {
								recordFailure(rec, coverPage, err)
							}
							if jobCtx.Err() != nil {
								return
							}
							f := failed.Add(1)
							report(regenProgressNotes("processing", done.Load(), total, f, force), false)
							continue
						}
						if hash != "" {
							select {
							case updatesCh <- store.ThumbnailUpdate{
								PublicID:  rec.PublicID,
								Page:      coverPage,
								ThumbHash: hash,
							}:
							case <-jobCtx.Done():
								return
							}
						}
						n := done.Add(1)
						report(regenProgressNotes("processing", n, total, failed.Load(), force), false)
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
					if err := s.store.UpdateThumbnailPagesBatch(writeCtx, batch); err != nil {
						s.logger.Warn("update thumbnail hashes batch failed", "count", len(batch), "error", err)
						failed.Add(int64(len(batch)))
					}
					batch = batch[:0]
				}
			}
			if len(batch) > 0 && writeCtx.Err() == nil {
				if err := s.store.UpdateThumbnailPagesBatch(writeCtx, batch); err != nil {
					s.logger.Warn("update thumbnail hashes batch failed", "count", len(batch), "error", err)
					failed.Add(int64(len(batch)))
				}
			}
		}

		if s.thumbs != nil {
			s.thumbs.ReleaseMemory()
		}
		finalNotes := regenProgressNotes("", done.Load(), total, failed.Load(), force)
		failMu.Lock()
		if len(failures) > 0 {
			finalNotes["failures"] = failures
		}
		failMu.Unlock()
		return finalNotes, jobCtx.Err()
	})
}
