package migrate

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path"
	"runtime"
	"strings"
	"sync"
	"unicode/utf8"

	"nana/internal/archive"
	"nana/internal/model"
	"nana/internal/scanner"
	"nana/internal/store"
)

// LRRBackup mirrors LANraragi's backup.json schema.
type LRRBackup struct {
	Archives   []LRRBackupArchive   `json:"archives"`
	Categories []LRRBackupCategory  `json:"categories"`
	Tankoubons []LRRBackupTankoubon `json:"tankoubons"`
}

type LRRBackupArchive struct {
	ArcID    string           `json:"arcid"`
	Title    string           `json:"title"`
	Filename string           `json:"filename"`
	Summary  string           `json:"summary"`
	Tags     string           `json:"tags"`
	Progress int64            `json:"progress,omitempty"`
	IsNew    *bool            `json:"isnew,omitempty"`
	Toc      []model.TocEntry `json:"toc,omitempty"`
}

func (a *LRRBackupArchive) UnmarshalJSON(data []byte) error {
	type rawArchive struct {
		ArcID    string           `json:"arcid"`
		Title    string           `json:"title"`
		Filename string           `json:"filename"`
		Summary  string           `json:"summary"`
		Tags     string           `json:"tags"`
		Progress int64            `json:"progress,omitempty"`
		IsNew    json.RawMessage  `json:"isnew,omitempty"`
		Toc      []model.TocEntry `json:"toc,omitempty"`
	}
	var ra rawArchive
	if err := json.Unmarshal(data, &ra); err != nil {
		return err
	}
	a.ArcID = ra.ArcID
	a.Title = ra.Title
	a.Filename = ra.Filename
	a.Summary = ra.Summary
	a.Tags = ra.Tags
	a.Progress = ra.Progress
	a.Toc = ra.Toc
	a.IsNew = nil
	if len(ra.IsNew) > 0 {
		s := strings.TrimSpace(string(ra.IsNew))
		if s != "" && s != "null" {
			switch strings.ToLower(strings.Trim(s, `"`)) {
			case "true", "1":
				v := true
				a.IsNew = &v
			case "false", "0":
				v := false
				a.IsNew = &v
			default:
				return fmt.Errorf("invalid isnew value: %s", s)
			}
		}
	}
	return nil
}

type LRRBackupCategory struct {
	CatID    string   `json:"catid"`
	Name     string   `json:"name"`
	Search   string   `json:"search"`
	Pinned   any      `json:"pinned,omitempty"`
	Archives []string `json:"archives"`
}

type LRRBackupTankoubon struct {
	TankID   string   `json:"tankid"`
	Name     string   `json:"name"`
	Summary  string   `json:"summary"`
	Tags     string   `json:"tags"`
	Archives []string `json:"archives"`
}

// ImportReport summarizes the outcome of a LANraragi backup import.
type ImportReport struct {
	ScannedFiles      int `json:"scanned_files"`
	ArchivesMatched   int `json:"archives_matched"`
	ArchivesUnmatched int `json:"archives_unmatched"`
	FavoritesImported int `json:"favorites_imported"`
}

// FixDoubleEncodedUTF8 repairs LANraragi Perl's double-encoded UTF-8 strings
// (UTF-8 bytes re-encoded as Latin-1 code points in UTF-8 JSON) while leaving valid UTF-8 untouched.
func FixDoubleEncodedUTF8(s string) string {
	if s == "" {
		return s
	}
	hasHighLatin1 := false
	raw := make([]byte, 0, len(s))
	for _, r := range s {
		if r > 0xFF {
			// Already contains real Unicode (> Latin-1), do not touch.
			return s
		}
		if r >= 0x80 {
			hasHighLatin1 = true
		}
		raw = append(raw, byte(r))
	}
	if !hasHighLatin1 {
		return s
	}
	if utf8.Valid(raw) {
		decoded := string(raw)
		// Confirm the decoded string actually contains non-ASCII runes.
		for _, r := range decoded {
			if r > 0x7F {
				return decoded
			}
		}
	}
	return s
}

// ImportLRRBackup scans ContentDir, maps legacy 512KB SHA-1 arcids to nana's new immutable IDs,
// and imports metadata, favorites (from static favorite categories), and TOC from backup.json.
// Legacy categories (other than favorite) and tankoubons are skipped.
func ImportLRRBackup(ctx context.Context, backupPath string, st *store.Store, sc *scanner.Scanner) (ImportReport, error) {
	var report ImportReport

	f, err := os.Open(backupPath)
	if err != nil {
		return report, fmt.Errorf("read backup %q: %w", backupPath, err)
	}
	var backup LRRBackup
	decErr := json.NewDecoder(f).Decode(&backup)
	_ = f.Close()
	if decErr != nil {
		return report, fmt.Errorf("parse backup json: %w", decErr)
	}

	// 1. Ensure all local CBZ files are indexed in SQLite with their new IDs.
	scanStats, err := sc.ScanOnce(ctx)
	if err != nil {
		return report, fmt.Errorf("scan content dir: %w", err)
	}
	report.ScannedFiles = scanStats.TotalFiles

	// 2. Build one-time lookup map: legacyArcID (first 512KB SHA-1) -> publicIDs, plus stem fallback.
	recs, err := st.ListAllActiveRecords(ctx)
	if err != nil {
		return report, fmt.Errorf("list active records: %w", err)
	}
	recordStem := func(rec store.ArchiveRecord) string {
		base := path.Base(rec.RelPath)
		if rec.Extension == archive.DirExtension {
			return base
		}
		return strings.TrimSuffix(base, path.Ext(base))
	}
	legacyToRecs := make(map[string][]store.ArchiveRecord, len(recs))
	stemToRecs := make(map[string][]store.ArchiveRecord, len(recs))
	var hashTargets []store.ArchiveRecord
	for _, rec := range recs {
		stem := recordStem(rec)
		stemToRecs[strings.ToLower(stem)] = append(stemToRecs[strings.ToLower(stem)], rec)
		if rec.Extension != archive.DirExtension {
			hashTargets = append(hashTargets, rec)
		}
	}
	if len(hashTargets) > 0 {
		type hashResult struct {
			legacyID string
			rec      store.ArchiveRecord
		}
		workers := min(max(runtime.GOMAXPROCS(0), 2), 4)
		jobsCh := make(chan store.ArchiveRecord, workers*4)
		resCh := make(chan hashResult, workers*4)
		var wg sync.WaitGroup
		for i := 0; i < workers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for rec := range jobsCh {
					if ctx.Err() != nil {
						return
					}
					abs, err := sc.Root().AbsPath(rec.RelPath)
					if err != nil {
						continue
					}
					if legacyID, err := archive.ComputeLegacyLRRArcID(abs); err == nil {
						select {
						case resCh <- hashResult{legacyID: legacyID, rec: rec}:
						case <-ctx.Done():
							return
						}
					}
				}
			}()
		}
		go func() {
			defer close(jobsCh)
			for _, rec := range hashTargets {
				select {
				case jobsCh <- rec:
				case <-ctx.Done():
					return
				}
			}
		}()
		go func() {
			wg.Wait()
			close(resCh)
		}()
		for hr := range resCh {
			legacyToRecs[hr.legacyID] = append(legacyToRecs[hr.legacyID], hr.rec)
		}
		if err := ctx.Err(); err != nil {
			return report, err
		}
	}

	// 3. Match backup archives to new immutable public IDs and apply metadata.
	oldToNewID := make(map[string]string, len(backup.Archives))
	usedNewID := make(map[string]bool, len(backup.Archives))

	resolveRecord := func(ba LRRBackupArchive) (store.ArchiveRecord, bool) {
		fixedName := strings.ToLower(strings.TrimSpace(FixDoubleEncodedUTF8(ba.Filename)))
		if cands := legacyToRecs[ba.ArcID]; len(cands) > 0 {
			for _, c := range cands {
				stem := strings.ToLower(recordStem(c))
				if !usedNewID[c.PublicID] && fixedName != "" && stem == fixedName {
					return c, true
				}
			}
			for _, c := range cands {
				if !usedNewID[c.PublicID] {
					return c, true
				}
			}
			return store.ArchiveRecord{}, false
		}
		if fixedName != "" {
			if cands := stemToRecs[fixedName]; len(cands) == 1 && !usedNewID[cands[0].PublicID] {
				return cands[0], true
			}
		}
		return store.ArchiveRecord{}, false
	}

	for _, ba := range backup.Archives {
		if err := ctx.Err(); err != nil {
			return report, err
		}
		rec, ok := resolveRecord(ba)
		if !ok {
			report.ArchivesUnmatched++
			continue
		}
		usedNewID[rec.PublicID] = true
		oldToNewID[ba.ArcID] = rec.PublicID
		report.ArchivesMatched++

		title := FixDoubleEncodedUTF8(ba.Title)
		summary := FixDoubleEncodedUTF8(ba.Summary)
		tags := FixDoubleEncodedUTF8(ba.Tags)
		var tagsPtr *string
		if strings.TrimSpace(tags) != "" {
			tagsPtr = &tags
		}
		if err := st.UpdateArchiveMetadata(ctx, rec.PublicID, &title, tagsPtr, &summary); err != nil {
			return report, fmt.Errorf("update archive %s: %w", rec.PublicID, err)
		}
		if ba.Progress > 0 {
			if err := st.UpdateProgress(ctx, rec.PublicID, ba.Progress); err != nil {
				return report, fmt.Errorf("update progress %s: %w", rec.PublicID, err)
			}
		}
		if ba.IsNew != nil {
			if err := st.SetIsNew(ctx, rec.PublicID, *ba.IsNew); err != nil {
				return report, fmt.Errorf("set isnew %s: %w", rec.PublicID, err)
			}
		}
		for _, toc := range ba.Toc {
			if err := st.UpsertToc(ctx, rec.PublicID, toc.Page, FixDoubleEncodedUTF8(toc.Name)); err != nil {
				return report, fmt.Errorf("upsert toc %s page %d: %w", rec.PublicID, toc.Page, err)
			}
		}
	}

	// 4. Import favorites from static favorite categories only; skip other categories and tankoubons.
	favoritedIDs := make(map[string]struct{})
	for _, bc := range backup.Categories {
		if err := ctx.Err(); err != nil {
			return report, err
		}
		name := FixDoubleEncodedUTF8(bc.Name)
		search := strings.TrimSpace(FixDoubleEncodedUTF8(bc.Search))
		if search != "" || !strings.Contains(strings.ToLower(name), "favorite") {
			continue
		}
		for _, oldArcID := range bc.Archives {
			newID, ok := oldToNewID[oldArcID]
			if !ok {
				continue
			}
			if _, seen := favoritedIDs[newID]; seen {
				continue
			}
			if _, err := st.SetFavorite(ctx, newID, true); err != nil {
				return report, fmt.Errorf("set favorite %s: %w", newID, err)
			}
			favoritedIDs[newID] = struct{}{}
			report.FavoritesImported++
		}
	}

	st.ReleaseMemory(ctx)
	return report, nil
}
