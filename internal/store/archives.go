package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"nana/internal/model"
)

// ArchiveRecord holds internal + external fields for a stored archive.
type ArchiveRecord struct {
	InternalID  int64
	PublicID    string
	RelPath     string
	Fingerprint []byte
	FileSize    int64
	FileMtimeNs int64
	Title       string
	Summary     string
	Extension   string
	PageCount   int64
	Progress    int64
	IsNew       bool
	LastReadAt  int64
	AddedAt     int64
	ThumbPage   int
	ThumbHash   string
	MissingAt   int64
}

// ScanSnapshot holds lightweight file state for fast differential scanning.
type ScanSnapshot struct {
	InternalID  int64
	PublicID    string
	RelPath     string
	Fingerprint []byte
	FileSize    int64
	FileMtimeNs int64
	MissingAt   int64
}

// UpsertScanInput describes a discovered/updated CBZ file during scanning.
type UpsertScanInput struct {
	RelPath     string
	Fingerprint []byte
	FileSize    int64
	FileMtimeNs int64
	Title       string
	Extension   string
	PageCount   int64
	AddedAt     int64
	AutoTags    []model.Tag
}

// AutoRuleUpdate carries re-evaluated automatic title and tags for an existing archive.
type AutoRuleUpdate struct {
	InternalID int64
	Title      string
	AutoTags   []model.Tag
}

// LoadScanSnapshots loads minimal metadata for all archives so the scanner can skip unchanged files in O(1).
func (s *Store) LoadScanSnapshots(ctx context.Context) ([]ScanSnapshot, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT id, public_id, relpath, fingerprint, file_size, file_mtime_ns, missing_since
		FROM archives
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []ScanSnapshot
	for rows.Next() {
		var snap ScanSnapshot
		if err := rows.Scan(
			&snap.InternalID,
			&snap.PublicID,
			&snap.RelPath,
			&snap.Fingerprint,
			&snap.FileSize,
			&snap.FileMtimeNs,
			&snap.MissingAt,
		); err != nil {
			return nil, err
		}
		out = append(out, snap)
	}
	return out, rows.Err()
}

// UpsertScannedBatch registers or updates a batch of scanned CBZ files inside one transaction.
// Returns the public IDs corresponding to each input.
func (s *Store) UpsertScannedBatch(ctx context.Context, items []UpsertScanInput) ([]string, error) {
	if len(items) == 0 {
		return nil, nil
	}
	publicIDs := make([]string, len(items))
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		tagCache := make(map[string]int64, 128)
		for i, item := range items {
			pubID, err := upsertScannedTx(ctx, tx, item, tagCache)
			if err != nil {
				return fmt.Errorf("upsert %q: %w", item.RelPath, err)
			}
			publicIDs[i] = pubID
		}
		return nil
	})
	return publicIDs, err
}

func upsertScannedTx(ctx context.Context, tx *sql.Tx, item UpsertScanInput, tagCache map[string]int64) (string, error) {
	now := item.AddedAt
	if now <= 0 {
		now = time.Now().Unix()
	}

	// 1. Check exact relpath match (handles in-place recompression / metadata update).
	var internalID int64
	var publicID string
	err := tx.QueryRowContext(ctx, `SELECT id, public_id FROM archives WHERE relpath = ?`, item.RelPath).Scan(&internalID, &publicID)
	if err == nil {
		_, err = tx.ExecContext(ctx, `
			UPDATE archives
			SET fingerprint = ?, file_size = ?, file_mtime_ns = ?, extension = ?, page_count = ?, missing_since = 0
			WHERE id = ?
		`, item.Fingerprint, item.FileSize, item.FileMtimeNs, item.Extension, item.PageCount, internalID)
		if err != nil {
			return "", err
		}
		titleChanged, err := updateAutoTitleTx(ctx, tx, internalID, item.Title)
		if err != nil {
			return "", err
		}
		tagsChanged, err := applyAutoTagsTx(ctx, tx, internalID, item.AutoTags, tagCache)
		if err != nil {
			return "", err
		}
		if titleChanged || tagsChanged {
			if err := syncArchiveFTSTx(ctx, tx, internalID); err != nil {
				return "", err
			}
		}
		return publicID, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}

	// 2. Check missing archive with identical fingerprint (handles file move / rename without losing state).
	err = tx.QueryRowContext(ctx, `
		SELECT id, public_id FROM archives
		WHERE fingerprint = ? AND missing_since > 0
		ORDER BY id ASC LIMIT 1
	`, item.Fingerprint).Scan(&internalID, &publicID)
	if err == nil {
		_, err = tx.ExecContext(ctx, `
			UPDATE archives
			SET relpath = ?, file_size = ?, file_mtime_ns = ?, extension = ?, page_count = ?, missing_since = 0
			WHERE id = ?
		`, item.RelPath, item.FileSize, item.FileMtimeNs, item.Extension, item.PageCount, internalID)
		if err != nil {
			return "", err
		}
		titleChanged, err := updateAutoTitleTx(ctx, tx, internalID, item.Title)
		if err != nil {
			return "", err
		}
		tagsChanged, err := applyAutoTagsTx(ctx, tx, internalID, item.AutoTags, tagCache)
		if err != nil {
			return "", err
		}
		if titleChanged || tagsChanged {
			if err := syncArchiveFTSTx(ctx, tx, internalID); err != nil {
				return "", err
			}
		}
		return publicID, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}

	// 3. Brand new archive.
	publicID = newPublicID()
	title := strings.TrimSpace(item.Title)
	if title == "" {
		title = item.RelPath
	}
	res, err := tx.ExecContext(ctx, `
		INSERT INTO archives (
			public_id, relpath, fingerprint, file_size, file_mtime_ns,
			title, title_sort_key, title_source, summary, extension, page_count,
			progress, is_new, last_read_at, added_at, thumb_page, thumb_hash, missing_since
		) VALUES (?, ?, ?, ?, ?, ?, ?, 'auto', '', ?, ?, 0, 1, 0, ?, 1, '', 0)
	`, publicID, item.RelPath, item.Fingerprint, item.FileSize, item.FileMtimeNs,
		title, model.NaturalSortKey(title), item.Extension, item.PageCount, now)
	if err != nil {
		return "", err
	}
	internalID, err = res.LastInsertId()
	if err != nil {
		return "", err
	}

	autoTags := append([]model.Tag(nil), item.AutoTags...)
	hasDateAdded := false
	for _, t := range autoTags {
		if t.Namespace == "date_added" {
			hasDateAdded = true
			break
		}
	}
	if !hasDateAdded {
		autoTags = append(autoTags, model.Tag{
			Raw:       "date_added:" + strconv.FormatInt(now, 10),
			Namespace: "date_added",
			Text:      strconv.FormatInt(now, 10),
		})
	}
	if _, err := applyAutoTagsTx(ctx, tx, internalID, autoTags, tagCache); err != nil {
		return "", err
	}
	if err := syncArchiveFTSTx(ctx, tx, internalID); err != nil {
		return "", err
	}
	return publicID, nil
}

// MarkMissing marks archives whose files were not seen on disk during a scan.
func (s *Store) MarkMissing(ctx context.Context, internalIDs []int64, now int64) error {
	if len(internalIDs) == 0 {
		return nil
	}
	return s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		stmt, err := tx.PrepareContext(ctx, `UPDATE archives SET missing_since = ? WHERE id = ? AND missing_since = 0`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for _, id := range internalIDs {
			if _, err := stmt.ExecContext(ctx, now, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// PurgeMissingOlderThan permanently removes archives missing for longer than cutoff
// and returns the purged public IDs so callers can clean up orphaned thumbnail files.
func (s *Store) PurgeMissingOlderThan(ctx context.Context, cutoff int64) ([]string, error) {
	var purgedIDs []string
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `SELECT id, public_id FROM archives WHERE missing_since > 0 AND missing_since <= ?`, cutoff)
		if err != nil {
			return err
		}
		type target struct {
			id    int64
			pubID string
		}
		var targets []target
		for rows.Next() {
			var t target
			if err := rows.Scan(&t.id, &t.pubID); err != nil {
				rows.Close()
				return err
			}
			targets = append(targets, t)
		}
		rows.Close()
		if len(targets) == 0 {
			return nil
		}
		purgedIDs = make([]string, 0, len(targets))
		for _, t := range targets {
			if _, err := tx.ExecContext(ctx, `DELETE FROM archives_fts WHERE rowid = ?`, t.id); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM archives WHERE id = ?`, t.id); err != nil {
				return err
			}
			purgedIDs = append(purgedIDs, t.pubID)
		}
		return nil
	})
	return purgedIDs, err
}

// GetArchiveRecord returns the internal + external metadata for a public ID.
func (s *Store) GetArchiveRecord(ctx context.Context, publicID string) (ArchiveRecord, error) {
	var rec ArchiveRecord
	var isNewInt int
	err := s.reader.QueryRowContext(ctx, `
		SELECT id, public_id, relpath, fingerprint, file_size, file_mtime_ns,
		       title, summary, extension, page_count, progress, is_new,
		       last_read_at, added_at, thumb_page, thumb_hash, missing_since
		FROM archives
		WHERE public_id = ? AND missing_since = 0
	`, publicID).Scan(
		&rec.InternalID, &rec.PublicID, &rec.RelPath, &rec.Fingerprint,
		&rec.FileSize, &rec.FileMtimeNs, &rec.Title, &rec.Summary,
		&rec.Extension, &rec.PageCount, &rec.Progress, &isNewInt,
		&rec.LastReadAt, &rec.AddedAt, &rec.ThumbPage, &rec.ThumbHash, &rec.MissingAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return ArchiveRecord{}, ErrNotFound
	}
	if err != nil {
		return ArchiveRecord{}, err
	}
	rec.IsNew = isNewInt != 0
	return rec, nil
}

// GetArchive returns the full API model.Archive including tags and TOC.
func (s *Store) GetArchive(ctx context.Context, publicID string) (model.Archive, error) {
	rec, err := s.GetArchiveRecord(ctx, publicID)
	if err != nil {
		return model.Archive{}, err
	}
	tagsMap, err := s.loadTagsForArchives(ctx, []int64{rec.InternalID})
	if err != nil {
		return model.Archive{}, err
	}
	tocMap, err := s.loadTocForArchives(ctx, []int64{rec.InternalID})
	if err != nil {
		return model.Archive{}, err
	}
	return rec.toModel(tagsMap[rec.InternalID], tocMap[rec.InternalID]), nil
}

// ListAllActiveRecords returns all non-missing archives (for batch thumbs / rule reapply).
func (s *Store) ListAllActiveRecords(ctx context.Context) ([]ArchiveRecord, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT id, public_id, relpath, fingerprint, file_size, file_mtime_ns,
		       title, summary, extension, page_count, progress, is_new,
		       last_read_at, added_at, thumb_page, thumb_hash, missing_since
		FROM archives
		WHERE missing_since = 0
		ORDER BY id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []ArchiveRecord
	for rows.Next() {
		var rec ArchiveRecord
		var isNewInt int
		if err := rows.Scan(
			&rec.InternalID, &rec.PublicID, &rec.RelPath, &rec.Fingerprint,
			&rec.FileSize, &rec.FileMtimeNs, &rec.Title, &rec.Summary,
			&rec.Extension, &rec.PageCount, &rec.Progress, &isNewInt,
			&rec.LastReadAt, &rec.AddedAt, &rec.ThumbPage, &rec.ThumbHash, &rec.MissingAt,
		); err != nil {
			return nil, err
		}
		rec.IsNew = isNewInt != 0
		out = append(out, rec)
	}
	return out, rows.Err()
}

// UpdateArchiveMetadata updates title, summary, and/or manual tags while preserving auto-tag suppression semantics.
func (s *Store) UpdateArchiveMetadata(ctx context.Context, publicID string, title, tagsRaw, summary *string) error {
	return s.execWriteTx(ctx, tagsRaw != nil, func(tx *sql.Tx) error {
		var internalID int64
		var curTitle, curTitleSource, curSummary string
		var curAddedAt int64
		err := tx.QueryRowContext(ctx, `SELECT id, title, title_source, summary, added_at FROM archives WHERE public_id = ?`, publicID).
			Scan(&internalID, &curTitle, &curTitleSource, &curSummary, &curAddedAt)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}

		newTitle := curTitle
		newTitleSource := curTitleSource
		if title != nil {
			trimmed := strings.TrimSpace(*title)
			if trimmed != "" {
				newTitle = trimmed
				if newTitle != curTitle {
					newTitleSource = "manual"
				}
			}
		}
		newSummary := curSummary
		if summary != nil {
			newSummary = *summary
		}
		newAddedAt := curAddedAt

		if tagsRaw != nil {
			parsed := model.ParseTags(*tagsRaw)
			for _, t := range parsed {
				if t.Namespace == "date_added" {
					if ts, parseErr := strconv.ParseInt(strings.TrimSpace(t.Text), 10, 64); parseErr == nil && ts > 0 {
						newAddedAt = ts
					}
				}
			}
			if err := replaceUserTagsTx(ctx, tx, internalID, parsed, nil); err != nil {
				return err
			}
		}

		if _, err := tx.ExecContext(ctx, `
			UPDATE archives
			SET title = ?, title_sort_key = ?, title_source = ?, summary = ?, added_at = ?
			WHERE id = ?
		`, newTitle, model.NaturalSortKey(newTitle), newTitleSource, newSummary, newAddedAt, internalID); err != nil {
			return err
		}

		return syncArchiveFTSTx(ctx, tx, internalID)
	})
}

// ApplyAutoTagsBatch updates auto tags (and auto-generated titles where title_source = 'auto')
// across many archives in a single transaction, skipping FTS re-indexing when nothing changed.
func (s *Store) ApplyAutoTagsBatch(ctx context.Context, updates []AutoRuleUpdate) error {
	if len(updates) == 0 {
		return nil
	}
	return s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		tagCache := make(map[string]int64, 128)
		for _, u := range updates {
			titleChanged, err := updateAutoTitleTx(ctx, tx, u.InternalID, u.Title)
			if err != nil {
				return err
			}
			tagsChanged, err := applyAutoTagsTx(ctx, tx, u.InternalID, u.AutoTags, tagCache)
			if err != nil {
				return err
			}
			if titleChanged || tagsChanged {
				if err := syncArchiveFTSTx(ctx, tx, u.InternalID); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

func updateAutoTitleTx(ctx context.Context, tx *sql.Tx, internalID int64, rawTitle string) (bool, error) {
	t := strings.TrimSpace(rawTitle)
	if t == "" {
		return false, nil
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE archives
		SET title = ?, title_sort_key = ?
		WHERE id = ? AND title_source = 'auto' AND title != ?
	`, t, model.NaturalSortKey(t), internalID, t)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// DeleteArchive removes an archive from SQLite and returns its relative path for file removal.
func (s *Store) DeleteArchive(ctx context.Context, publicID string) (string, error) {
	var relPath string
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		var internalID int64
		err := tx.QueryRowContext(ctx, `SELECT id, relpath FROM archives WHERE public_id = ?`, publicID).Scan(&internalID, &relPath)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM archives_fts WHERE rowid = ?`, internalID); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM archives WHERE id = ?`, internalID)
		return err
	})
	return relPath, err
}

// UpdateProgress updates reading progress, last_read_at, and clears is_new.
func (s *Store) UpdateProgress(ctx context.Context, publicID string, page int64) error {
	if page < 0 {
		page = 0
	}
	now := time.Now().Unix()
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE archives
			SET progress = ?, last_read_at = ?, is_new = 0
			WHERE public_id = ? AND missing_since = 0
		`, page, now, publicID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// SetIsNew toggles the unread/new flag for an archive.
func (s *Store) SetIsNew(ctx context.Context, publicID string, isNew bool) error {
	flag := 0
	if isNew {
		flag = 1
	}
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE archives SET is_new = ? WHERE public_id = ? AND missing_since = 0
		`, flag, publicID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// UpdateThumbnailPage sets the page used as cover thumbnail and updates thumb_hash.
func (s *Store) UpdateThumbnailPage(ctx context.Context, publicID string, page int, thumbHash string) error {
	if page < 1 {
		page = 1
	}
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE archives SET thumb_page = ?, thumb_hash = ? WHERE public_id = ? AND missing_since = 0
		`, page, thumbHash, publicID)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// ThumbnailUpdate describes one archive cover thumbnail hash update.
type ThumbnailUpdate struct {
	PublicID  string
	Page      int
	ThumbHash string
}

// UpdateThumbnailPagesBatch persists multiple thumbnail hashes in a single transaction.
func (s *Store) UpdateThumbnailPagesBatch(ctx context.Context, updates []ThumbnailUpdate) error {
	if len(updates) == 0 {
		return nil
	}
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		stmt, err := tx.PrepareContext(ctx, `
			UPDATE archives SET thumb_page = ?, thumb_hash = ? WHERE public_id = ? AND missing_since = 0
		`)
		if err != nil {
			return err
		}
		defer stmt.Close()
		for _, u := range updates {
			p := u.Page
			if p < 1 {
				p = 1
			}
			if _, err := stmt.ExecContext(ctx, p, u.ThumbHash, u.PublicID); err != nil {
				return err
			}
		}
		return nil
	})
}

// UpdatePageCount updates the cached page count when an archive is opened.
func (s *Store) UpdatePageCount(ctx context.Context, publicID string, pageCount int64) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE archives SET page_count = ? WHERE public_id = ?`, pageCount, publicID)
		return err
	})
}

// UpsertToc adds or updates a table-of-contents bookmark entry.
func (s *Store) UpsertToc(ctx context.Context, publicID string, page int, title string) error {
	if page < 1 {
		return errors.New("page must be >= 1")
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = fmt.Sprintf("Page %d", page)
	}
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var internalID int64
		err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).Scan(&internalID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO archive_toc (archive_id, page, name) VALUES (?, ?, ?)
			ON CONFLICT(archive_id, page) DO UPDATE SET name = excluded.name
		`, internalID, page, title)
		return err
	})
}

// DeleteToc removes a table-of-contents entry for the given page.
func (s *Store) DeleteToc(ctx context.Context, publicID string, page int) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var internalID int64
		err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).Scan(&internalID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM archive_toc WHERE archive_id = ? AND page = ?`, internalID, page)
		return err
	})
}

// ServerInfo returns summary library counters for GET /api/info.
func (s *Store) ServerInfo(ctx context.Context) (model.ServerInfo, error) {
	var totalArchives, totalPagesRead int64
	err := s.reader.QueryRowContext(ctx, `
		SELECT COUNT(*), COALESCE(SUM(progress), 0)
		FROM archives
		WHERE missing_since = 0
	`).Scan(&totalArchives, &totalPagesRead)
	if err != nil {
		return model.ServerInfo{}, err
	}
	return model.ServerInfo{
		Name:                 "nana",
		Motd:                 "Standalone Go + SQLite Comic Server",
		Version:              "2.0.0",
		VersionName:          "nana standalone",
		TotalArchives:        totalArchives,
		TotalPagesRead:       totalPagesRead,
		ServerTracksProgress: true,
		NoFunMode:            false,
		ArchivesPerPage:      s.archivesPerPage,
	}, nil
}

// TagStats returns tag frequencies for GET /api/database/stats.
// Results are cached in memory and only invalidated on archive/tag structural changes
// (not on reading progress, TOC, or job updates). Concurrent misses are coalesced via singleflight.
func (s *Store) TagStats(ctx context.Context, minWeight int) ([]model.TagStat, error) {
	if minWeight < 1 {
		minWeight = 1
	}

	curGen := s.tagStatsGen.Load()
	s.tagStatsMu.RLock()
	if s.tagStatsCached != nil && s.tagStatsCachedGen == curGen {
		all := s.tagStatsCached
		s.tagStatsMu.RUnlock()
		return filterTagStatsMinWeight(all, minWeight), nil
	}
	s.tagStatsMu.RUnlock()

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	all, err := s.tagStatsSF.Do(curGen, func() ([]model.TagStat, error) {
		s.tagStatsMu.RLock()
		if s.tagStatsCached != nil && s.tagStatsCachedGen == curGen {
			cached := s.tagStatsCached
			s.tagStatsMu.RUnlock()
			return cached, nil
		}
		s.tagStatsMu.RUnlock()

		// Decouple shared singleflight query from any single caller's cancellation.
		qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()

		// Fast check via partial index idx_archives_missing_only: when no archives are missing
		// (the common steady state), FK ON DELETE CASCADE guarantees every archive_tags row
		// belongs to an active archive, so we can aggregate purely from tags + covering index.
		var hasMissing int
		_ = s.reader.QueryRowContext(qCtx, `SELECT EXISTS(SELECT 1 FROM archives WHERE missing_since > 0)`).Scan(&hasMissing)

		query := `
			SELECT t.namespace, t.name, COUNT(at.archive_id) AS weight
			FROM tags t
			JOIN archive_tags at ON at.tag_id = t.id AND at.source != 'suppressed'
			GROUP BY t.id
			ORDER BY weight DESC, t.namespace ASC, t.name ASC
		`
		if hasMissing != 0 {
			query = `
				SELECT t.namespace, t.name, COUNT(at.archive_id) AS weight
				FROM tags t
				JOIN archive_tags at ON at.tag_id = t.id AND at.source != 'suppressed'
				WHERE at.archive_id NOT IN (SELECT id FROM archives WHERE missing_since > 0)
				GROUP BY t.id
				ORDER BY weight DESC, t.namespace ASC, t.name ASC
			`
		}
		rows, err := s.reader.QueryContext(qCtx, query)
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		computed := make([]model.TagStat, 0, 128)
		for rows.Next() {
			var st model.TagStat
			if err := rows.Scan(&st.Namespace, &st.Text, &st.Weight); err != nil {
				return nil, err
			}
			computed = append(computed, st)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}

		s.tagStatsMu.Lock()
		if s.tagStatsGen.Load() == curGen {
			s.tagStatsCached = computed
			s.tagStatsCachedGen = curGen
		}
		s.tagStatsMu.Unlock()
		return computed, nil
	})
	if err != nil {
		return nil, err
	}

	return filterTagStatsMinWeight(all, minWeight), nil
}

func filterTagStatsMinWeight(all []model.TagStat, minWeight int) []model.TagStat {
	if minWeight <= 1 {
		out := make([]model.TagStat, len(all))
		copy(out, all)
		return out
	}
	out := make([]model.TagStat, 0, len(all))
	for _, st := range all {
		if st.Weight >= minWeight {
			out = append(out, st)
		} else {
			break // sorted by weight DESC
		}
	}
	return out
}

// --- internal tag & FTS helpers ---

func ensureTagIDTx(ctx context.Context, tx *sql.Tx, tag model.Tag, tagCache map[string]int64) (int64, error) {
	ns := strings.ToLower(strings.TrimSpace(tag.Namespace))
	name := strings.TrimSpace(tag.Text)
	if name == "" {
		return 0, errors.New("empty tag name")
	}
	nameLower := strings.ToLower(name)
	cacheKey := ns + "\x00" + nameLower
	if tagCache != nil {
		if id, ok := tagCache[cacheKey]; ok {
			return id, nil
		}
	}
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE namespace = ? AND name_lower = ?`, ns, nameLower).Scan(&id)
	if err == nil {
		if tagCache != nil {
			tagCache[cacheKey] = id
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO tags (namespace, name, name_lower) VALUES (?, ?, ?)`, ns, name, nameLower)
	if err != nil {
		// Handle concurrent/duplicate insert gracefully.
		if err2 := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE namespace = ? AND name_lower = ?`, ns, nameLower).Scan(&id); err2 == nil {
			if tagCache != nil {
				tagCache[cacheKey] = id
			}
			return id, nil
		}
		return 0, err
	}
	id, err = res.LastInsertId()
	if err == nil && tagCache != nil {
		tagCache[cacheKey] = id
	}
	return id, err
}

// applyAutoTagsTx reconciles 'auto' tags without overriding 'manual' or 'suppressed' entries.
// Returns changed=true if any archive_tags row was inserted or deleted.
func applyAutoTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, autoTags []model.Tag, tagCache map[string]int64) (bool, error) {
	desired := make(map[int64]struct{}, len(autoTags))
	for _, t := range autoTags {
		if strings.TrimSpace(t.Text) == "" {
			continue
		}
		tid, err := ensureTagIDTx(ctx, tx, t, tagCache)
		if err != nil {
			return false, err
		}
		desired[tid] = struct{}{}
	}

	existing := make(map[int64]string)
	rows, err := tx.QueryContext(ctx, `SELECT tag_id, source FROM archive_tags WHERE archive_id = ?`, archiveID)
	if err != nil {
		return false, err
	}
	for rows.Next() {
		var tid int64
		var src string
		if err := rows.Scan(&tid, &src); err != nil {
			rows.Close()
			return false, err
		}
		existing[tid] = src
	}
	rows.Close()

	changed := false
	// Remove stale auto tags no longer produced by path rules.
	for tid, src := range existing {
		if src == "auto" {
			if _, ok := desired[tid]; !ok {
				if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return false, err
				}
				changed = true
			}
		}
	}

	// Insert new auto tags unless already manual or suppressed.
	for tid := range desired {
		if _, exists := existing[tid]; exists {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'auto')`, archiveID, tid); err != nil {
			return false, err
		}
		changed = true
	}
	return changed, nil
}

// replaceUserTagsTx applies user-submitted tags while marking removed auto tags as 'suppressed'.
func replaceUserTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, wantTags []model.Tag, tagCache map[string]int64) error {
	desired := make(map[int64]struct{}, len(wantTags))
	for _, t := range wantTags {
		if strings.TrimSpace(t.Text) == "" {
			continue
		}
		tid, err := ensureTagIDTx(ctx, tx, t, tagCache)
		if err != nil {
			return err
		}
		desired[tid] = struct{}{}
	}

	existing := make(map[int64]string)
	rows, err := tx.QueryContext(ctx, `SELECT tag_id, source FROM archive_tags WHERE archive_id = ?`, archiveID)
	if err != nil {
		return err
	}
	for rows.Next() {
		var tid int64
		var src string
		if err := rows.Scan(&tid, &src); err != nil {
			rows.Close()
			return err
		}
		existing[tid] = src
	}
	rows.Close()

	for tid, src := range existing {
		if _, keep := desired[tid]; !keep {
			switch src {
			case "auto":
				if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'suppressed' WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return err
				}
			case "manual":
				if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return err
				}
			}
		}
	}

	for tid := range desired {
		src, exists := existing[tid]
		if !exists {
			if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'manual')`, archiveID, tid); err != nil {
				return err
			}
		} else if src == "suppressed" {
			if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'manual' WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
				return err
			}
		}
	}
	return nil
}

func syncArchiveFTSTx(ctx context.Context, tx *sql.Tx, archiveID int64) error {
	var title, summary string
	if err := tx.QueryRowContext(ctx, `SELECT title, summary FROM archives WHERE id = ?`, archiveID).Scan(&title, &summary); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT t.namespace, t.name
		FROM archive_tags at
		JOIN tags t ON t.id = at.tag_id
		WHERE at.archive_id = ? AND at.source != 'suppressed'
	`, archiveID)
	if err != nil {
		return err
	}
	var tagParts []string
	for rows.Next() {
		var ns, name string
		if err := rows.Scan(&ns, &name); err != nil {
			rows.Close()
			return err
		}
		if ns != "" {
			tagParts = append(tagParts, ns+":"+name, name)
		} else {
			tagParts = append(tagParts, name)
		}
	}
	rows.Close()

	if _, err := tx.ExecContext(ctx, `DELETE FROM archives_fts WHERE rowid = ?`, archiveID); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO archives_fts(rowid, title, summary, tags_text) VALUES (?, ?, ?, ?)
	`, archiveID, title, summary, strings.Join(tagParts, " "))
	return err
}

const sqlInChunkSize = 500

func (s *Store) loadArchivesByIDs(ctx context.Context, ids []int64) (map[int64]ArchiveRecord, error) {
	recByID := make(map[int64]ArchiveRecord, len(ids))
	if len(ids) == 0 {
		return recByID, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		ph, phArgs := int64InClause(chunk)
		rRows, err := s.reader.QueryContext(ctx, `
			SELECT id, public_id, relpath, fingerprint, file_size, file_mtime_ns,
			       title, summary, extension, page_count, progress, is_new,
			       last_read_at, added_at, thumb_page, thumb_hash, missing_since
			FROM archives WHERE id IN (`+ph+`)
		`, phArgs...)
		if err != nil {
			return nil, err
		}
		for rRows.Next() {
			var rec ArchiveRecord
			var isNewInt int
			if err := rRows.Scan(
				&rec.InternalID, &rec.PublicID, &rec.RelPath, &rec.Fingerprint,
				&rec.FileSize, &rec.FileMtimeNs, &rec.Title, &rec.Summary,
				&rec.Extension, &rec.PageCount, &rec.Progress, &isNewInt,
				&rec.LastReadAt, &rec.AddedAt, &rec.ThumbPage, &rec.ThumbHash, &rec.MissingAt,
			); err != nil {
				rRows.Close()
				return nil, err
			}
			rec.IsNew = isNewInt != 0
			recByID[rec.InternalID] = rec
		}
		if err := rRows.Err(); err != nil {
			rRows.Close()
			return nil, err
		}
		rRows.Close()
	}
	return recByID, nil
}

func (s *Store) loadTagsForArchives(ctx context.Context, ids []int64) (map[int64][]model.Tag, error) {
	result := make(map[int64][]model.Tag, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		placeholders, args := int64InClause(chunk)
		rows, err := s.reader.QueryContext(ctx, `
			SELECT at.archive_id, t.namespace, t.name
			FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id IN (`+placeholders+`) AND at.source != 'suppressed'
			ORDER BY t.namespace ASC, t.name ASC
		`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var aid int64
			var ns, name string
			if err := rows.Scan(&aid, &ns, &name); err != nil {
				rows.Close()
				return nil, err
			}
			raw := name
			if ns != "" {
				raw = ns + ":" + name
			}
			result[aid] = append(result[aid], model.Tag{
				Raw:       raw,
				Namespace: ns,
				Text:      name,
			})
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}
	return result, nil
}

func (s *Store) loadTocForArchives(ctx context.Context, ids []int64) (map[int64][]model.TocEntry, error) {
	result := make(map[int64][]model.TocEntry, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		placeholders, args := int64InClause(chunk)
		rows, err := s.reader.QueryContext(ctx, `
			SELECT archive_id, page, name
			FROM archive_toc
			WHERE archive_id IN (`+placeholders+`)
			ORDER BY page ASC
		`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var aid int64
			var entry model.TocEntry
			if err := rows.Scan(&aid, &entry.Page, &entry.Name); err != nil {
				rows.Close()
				return nil, err
			}
			result[aid] = append(result[aid], entry)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}
	return result, nil
}

func (r ArchiveRecord) toModel(tags []model.Tag, toc []model.TocEntry) model.Archive {
	if tags == nil {
		tags = []model.Tag{}
	}
	if toc == nil {
		toc = []model.TocEntry{}
	}
	return model.Archive{
		ID:           r.PublicID,
		IsTankoubon:  false,
		Title:        r.Title,
		Filename:     r.RelPath,
		TagsRaw:      model.FormatTagsRaw(tags),
		Tags:         tags,
		Summary:      r.Summary,
		IsNew:        r.IsNew,
		Extension:    r.Extension,
		Progress:     r.Progress,
		PageCount:    r.PageCount,
		LastReadTime: r.LastReadAt,
		Size:         r.FileSize,
		Toc:          toc,
	}
}

func int64InClause(ids []int64) (string, []any) {
	var b strings.Builder
	args := make([]any, len(ids))
	for i, id := range ids {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('?')
		args[i] = id
	}
	return b.String(), args
}
