package thumb

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
)

// Generated archive public IDs never contain separators, dots, or glob
// metacharacters; anything else must not reach a filesystem path.
var thumbPublicIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

func shardPrefix(publicID string) string {
	if len(publicID) >= 2 {
		return publicID[:2]
	}
	return "00"
}

// CoverPath returns the persistent WebP path for an archive cover thumbnail.
func (m *Manager) CoverPath(publicID string) string {
	return filepath.Join(m.coversDir, shardPrefix(publicID), publicID+".webp")
}

// PageThumbPath returns the cached WebP path for a specific 1-based page thumbnail.
func (m *Manager) PageThumbPath(publicID string, page int) string {
	return filepath.Join(m.pagesDir, shardPrefix(publicID), fmt.Sprintf("%s_p%d.webp", publicID, page))
}

// CoverExists checks if the cover thumbnail file already exists on disk.
func (m *Manager) CoverExists(publicID string) bool {
	st, err := os.Stat(m.CoverPath(publicID))
	return err == nil && st.Size() > 0
}

// RemoveCover deletes only the persistent cover thumbnail for an archive.
func (m *Manager) RemoveCover(publicID string) {
	if !thumbPublicIDPattern.MatchString(publicID) {
		return
	}
	mu := m.coverLockFor(publicID)
	mu.Lock()
	_ = os.Remove(m.CoverPath(publicID))
	mu.Unlock()
}

// RemoveArchiveThumbs deletes cover and cached page thumbnails for a removed archive.
func (m *Manager) RemoveArchiveThumbs(publicID string) {
	if !thumbPublicIDPattern.MatchString(publicID) {
		return
	}
	_ = os.Remove(m.CoverPath(publicID))
	pattern := filepath.Join(m.pagesDir, shardPrefix(publicID), publicID+"_p*.webp")
	if matches, err := filepath.Glob(pattern); err == nil {
		for _, p := range matches {
			_ = os.Remove(p)
		}
	}
}

// StorageStats summarizes on-disk cover and page thumbnail cache usage.
type StorageStats struct {
	CoversCount         int
	CoversBytes         int64
	MissingCoversCount  int
	PageCacheCount      int
	PageCacheBytes      int64
	PageCacheLimitBytes int64
	OrphanCount         int
	OrphanBytes         int64
}

func coverPublicIDFromName(name string) (string, bool) {
	if !strings.HasSuffix(name, ".webp") || strings.HasPrefix(name, ".") {
		return "", false
	}
	id := strings.TrimSuffix(name, ".webp")
	if id == "" {
		return "", false
	}
	return id, true
}

func pageThumbPublicIDFromName(name string) (string, bool) {
	if !strings.HasSuffix(name, ".webp") || strings.HasPrefix(name, ".") {
		return "", false
	}
	stem := strings.TrimSuffix(name, ".webp")
	idx := strings.LastIndex(stem, "_p")
	if idx <= 0 {
		return "", false
	}
	return stem[:idx], true
}

// StorageStats inspects cover and page cache directories in one pass to compute sizes,
// missing cover counts (relative to activeIDs), and orphan thumbnail counts (relative to knownIDs).
func (m *Manager) StorageStats(activeIDs, knownIDs map[string]struct{}) StorageStats {
	st := StorageStats{
		PageCacheLimitBytes: m.pageCacheLimit,
	}
	activeCovered := 0

	_ = filepath.WalkDir(m.coversDir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		pubID, ok := coverPublicIDFromName(d.Name())
		if !ok {
			return nil
		}
		info, err := d.Info()
		if err != nil || info.Size() <= 0 {
			return nil
		}
		sz := info.Size()
		st.CoversCount++
		st.CoversBytes += sz
		if _, ok := activeIDs[pubID]; ok {
			activeCovered++
		}
		if knownIDs != nil {
			if _, ok := knownIDs[pubID]; !ok {
				st.OrphanCount++
				st.OrphanBytes += sz
			}
		}
		return nil
	})
	if len(activeIDs) > activeCovered {
		st.MissingCoversCount = len(activeIDs) - activeCovered
	}

	_ = filepath.WalkDir(m.pagesDir, func(_ string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		pubID, ok := pageThumbPublicIDFromName(d.Name())
		if !ok {
			return nil
		}
		info, err := d.Info()
		if err != nil || info.Size() <= 0 {
			return nil
		}
		sz := info.Size()
		st.PageCacheCount++
		st.PageCacheBytes += sz
		if knownIDs != nil {
			if _, ok := knownIDs[pubID]; !ok {
				st.OrphanCount++
				st.OrphanBytes += sz
			}
		}
		return nil
	})

	return st
}

// ClearPageCache removes all cached on-demand page thumbnail files while keeping cover thumbnails intact.
func (m *Manager) ClearPageCache() (int, int64, error) {
	var removed int
	var freed int64
	err := filepath.WalkDir(m.pagesDir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || d.IsDir() {
			return nil
		}
		if _, ok := pageThumbPublicIDFromName(d.Name()); !ok {
			return nil
		}
		var sz int64
		if info, err := d.Info(); err == nil {
			sz = info.Size()
		}
		if rmErr := os.Remove(p); rmErr == nil {
			removed++
			freed += sz
		}
		return nil
	})
	m.estimatedPageBytes.Store(0)
	m.ReleaseMemory()
	return removed, freed, err
}

// PruneOrphanThumbs removes cover and page thumbnails whose public IDs are no longer in knownIDs.
func (m *Manager) PruneOrphanThumbs(knownIDs map[string]struct{}) (int, int64, error) {
	var removed int
	var freed int64

	pruneDir := func(root string, parse func(string) (string, bool)) error {
		return filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil || d.IsDir() {
				return nil
			}
			pubID, ok := parse(d.Name())
			if !ok {
				return nil
			}
			if _, exists := knownIDs[pubID]; exists {
				return nil
			}
			var sz int64
			if info, err := d.Info(); err == nil {
				sz = info.Size()
			}
			if rmErr := os.Remove(p); rmErr == nil {
				removed++
				freed += sz
			}
			return nil
		})
	}

	err1 := pruneDir(m.coversDir, coverPublicIDFromName)
	err2 := pruneDir(m.pagesDir, pageThumbPublicIDFromName)
	m.estimatedPageBytes.Store(0)
	m.ReleaseMemory()
	return removed, freed, errors.Join(err1, err2)
}

func (m *Manager) ensureDir(dir string) error {
	if _, ok := m.createdDirs.Load(dir); ok {
		return nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	m.createdDirs.Store(dir, struct{}{})
	return nil
}

func (m *Manager) writeFileAtomic(dstPath string, data []byte) error {
	dir := filepath.Dir(dstPath)
	if err := m.ensureDir(dir); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".thumb-*.tmp")
	if err != nil && errors.Is(err, os.ErrNotExist) {
		m.createdDirs.Delete(dir)
		if mkErr := m.ensureDir(dir); mkErr != nil {
			return mkErr
		}
		tmp, err = os.CreateTemp(dir, ".thumb-*.tmp")
	}
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	var renameErr error
	attempts := 1
	if runtime.GOOS == "windows" {
		attempts = 5
	}
	for i := 0; i < attempts; i++ {
		renameErr = os.Rename(tmpName, dstPath)
		if renameErr == nil {
			return nil
		}
		if i+1 < attempts {
			time.Sleep(time.Duration(i+1) * 15 * time.Millisecond)
		}
	}
	_ = os.Remove(tmpName)
	return renameErr
}

func (m *Manager) schedulePrunePageCache() {
	m.memMu.Lock()
	if m.closed {
		m.memMu.Unlock()
		return
	}
	m.bgWG.Add(1)
	m.memMu.Unlock()
	go func() {
		defer m.bgWG.Done()
		m.prunePageCache()
	}()
}

func (m *Manager) prunePageCache() {
	if !m.pruning.CompareAndSwap(false, true) {
		return
	}
	defer m.pruning.Store(false)

	type fileEntry struct {
		path  string
		size  int64
		mtime time.Time
	}
	var entries []fileEntry
	var total int64
	staleCutoff := time.Now().Add(-1 * time.Hour)

	_ = filepath.WalkDir(m.pagesDir, func(p string, d fs.DirEntry, err error) error {
		if m.bgCtx.Err() != nil {
			return filepath.SkipAll
		}
		if err != nil || d.IsDir() {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".thumb-") && strings.HasSuffix(name, ".tmp") {
			// Skip active in-flight temp files; sweep only orphaned stale temps.
			if info, infoErr := d.Info(); infoErr == nil && info.ModTime().Before(staleCutoff) {
				_ = os.Remove(p)
			}
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		sz := info.Size()
		total += sz
		entries = append(entries, fileEntry{path: p, size: sz, mtime: info.ModTime()})
		return nil
	})

	if m.bgCtx.Err() != nil {
		return
	}
	m.lastPruneUnix.Store(time.Now().Unix())
	if total <= m.pageCacheLimit {
		m.estimatedPageBytes.Store(total)
		return
	}

	target := (m.pageCacheLimit * 8) / 10
	slices.SortFunc(entries, func(a, b fileEntry) int {
		return cmp.Compare(a.mtime.UnixNano(), b.mtime.UnixNano())
	})
	for _, e := range entries {
		if m.bgCtx.Err() != nil || total <= target {
			break
		}
		if os.Remove(e.path) == nil {
			total -= e.size
		}
	}
	m.estimatedPageBytes.Store(total)
}
