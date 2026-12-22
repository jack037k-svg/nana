package scanner

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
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

	absRoot := s.root.AbsDir()
	watched := make(map[string]struct{})
	warnedWatchLimit := false

	isIgnoredUnderRoot := func(p string) bool {
		rel, relErr := filepath.Rel(absRoot, p)
		if relErr != nil || rel == "." {
			return false
		}
		if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return true
		}
		for _, seg := range strings.Split(filepath.ToSlash(rel), "/") {
			if archive.IsIgnoredEntryName(seg) {
				return true
			}
		}
		return false
	}

	addDirTree := func(root string) {
		cleanRoot := filepath.Clean(root)
		if cleanRoot != absRoot && isIgnoredUnderRoot(cleanRoot) {
			return
		}
		_ = filepath.WalkDir(cleanRoot, func(p string, d fs.DirEntry, err error) error {
			if err != nil || !d.IsDir() {
				return nil
			}
			if d.Type()&fs.ModeSymlink != 0 {
				return nil
			}
			if p != absRoot && isIgnoredUnderRoot(p) {
				return filepath.SkipDir
			}
			cleanP := filepath.Clean(p)
			if _, exists := watched[cleanP]; exists {
				return nil
			}
			if addErr := watcher.Add(cleanP); addErr != nil {
				if errors.Is(addErr, syscall.ENOSPC) {
					if !warnedWatchLimit {
						warnedWatchLimit = true
						s.logger.Warn("fsnotify watch limit reached (ENOSPC); increase fs.inotify.max_user_watches or rely on periodic scans", "dir", cleanP)
					}
					return filepath.SkipAll
				}
				s.logger.Warn("fsnotify watch error", "dir", cleanP, "error", addErr)
				return nil
			}
			watched[cleanP] = struct{}{}
			return nil
		})
	}

	removeDirTree := func(target string) {
		cleanTarget := filepath.Clean(target)
		prefix := cleanTarget + string(filepath.Separator)
		for p := range watched {
			if p == cleanTarget || strings.HasPrefix(p, prefix) {
				_ = watcher.Remove(p)
				delete(watched, p)
			}
		}
	}

	if err := os.MkdirAll(absRoot, 0o755); err == nil {
		addDirTree(absRoot)
	}

	// Run scans on a dedicated coalesced goroutine so watcher.Events is drained continuously.
	scanTriggerCh := make(chan struct{}, 1)
	var scanWG sync.WaitGroup
	scanWG.Add(1)
	go func() {
		defer scanWG.Done()
		for {
			select {
			case <-ctx.Done():
				return
			case <-scanTriggerCh:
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
			}
		}
	}()
	defer scanWG.Wait()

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
			select {
			case scanTriggerCh <- struct{}{}:
			default:
			}
		case ev, ok := <-watcher.Events:
			if !ok {
				return
			}
			// Ignore pure chmod updates and hidden/temp entries (e.g. .upload-*.tmp, dotfiles).
			if ev.Op == fsnotify.Chmod {
				continue
			}
			if isIgnoredUnderRoot(ev.Name) {
				continue
			}
			if ev.Has(fsnotify.Remove) || ev.Has(fsnotify.Rename) {
				removeDirTree(ev.Name)
				triggerScan()
				continue
			}
			if ev.Has(fsnotify.Create) {
				if info, err := os.Stat(ev.Name); err == nil && info.IsDir() {
					addDirTree(ev.Name)
					triggerScan()
					continue
				}
			}
			if archive.IsSupportedArchiveExt(ev.Name) || archive.IsSupportedImageExt(ev.Name) {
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
