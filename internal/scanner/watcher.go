package scanner

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/fsnotify/fsnotify"

	"nana/internal/archive"
)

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
			if p != root && archive.IsIgnoredEntryName(d.Name()) {
				return filepath.SkipDir
			}
			if addErr := watcher.Add(p); addErr != nil {
				s.logger.Warn("fsnotify watch limit or error", "dir", p, "error", addErr)
			}
			return nil
		})
	}

	if err := os.MkdirAll(s.root.Dir(), 0o755); err == nil {
		addDirTree(s.root.Dir())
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
			if archive.IsSupportedArchiveExt(ev.Name) || archive.IsSupportedImageExt(ev.Name) || ev.Has(fsnotify.Remove) || ev.Has(fsnotify.Rename) {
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
