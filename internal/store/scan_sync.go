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

// LibrarySummary aggregates active/missing archive counts and reading stats.
type LibrarySummary struct {
	ActiveArchives  int64
	MissingArchives int64
	TotalPagesRead  int64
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
		syncer, err := newFTSSyncer(ctx, tx)
		if err != nil {
			return err
		}
		defer syncer.Close()
		tagCache := make(map[string]int64, 128)
		for i, item := range items {
			pubID, err := upsertScannedTx(ctx, tx, syncer, item, tagCache)
			if err != nil {
				return fmt.Errorf("upsert %q: %w", item.RelPath, err)
			}
			publicIDs[i] = pubID
		}
		return nil
	})
	return publicIDs, err
}

func upsertScannedTx(ctx context.Context, tx *sql.Tx, syncer *ftsSyncer, item UpsertScanInput, tagCache map[string]int64) (string, error) {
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
		if _, err := syncAutoMetadataTx(ctx, tx, syncer, internalID, item.Title, item.AutoTags, tagCache); err != nil {
			return "", err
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
		if _, err := syncAutoMetadataTx(ctx, tx, syncer, internalID, item.Title, item.AutoTags, tagCache); err != nil {
			return "", err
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
		ts := strconv.FormatInt(now, 10)
		autoTags = append(autoTags, model.Tag{
			Raw:       "date_added:" + ts,
			Namespace: "date_added",
			Text:      ts,
		})
	}
	if _, err := applyAutoTagsTx(ctx, tx, internalID, autoTags, tagCache); err != nil {
		return "", err
	}
	if err := syncer.sync(ctx, internalID); err != nil {
		return "", err
	}
	return publicID, nil
}

// ApplyAutoTagsBatch updates auto tags (and auto-generated titles where title_source = 'auto')
// across many archives in a single transaction, returning the number of archives actually modified.
func (s *Store) ApplyAutoTagsBatch(ctx context.Context, updates []AutoRuleUpdate) (int, error) {
	if len(updates) == 0 {
		return 0, nil
	}
	changedCount := 0
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		syncer, err := newFTSSyncer(ctx, tx)
		if err != nil {
			return err
		}
		defer syncer.Close()
		tagCache := make(map[string]int64, 128)
		for _, u := range updates {
			changed, err := syncAutoMetadataTx(ctx, tx, syncer, u.InternalID, u.Title, u.AutoTags, tagCache)
			if err != nil {
				return err
			}
			if changed {
				changedCount++
			}
		}
		return nil
	})
	return changedCount, err
}

func syncAutoMetadataTx(ctx context.Context, tx *sql.Tx, syncer *ftsSyncer, internalID int64, rawTitle string, autoTags []model.Tag, tagCache map[string]int64) (bool, error) {
	titleChanged, err := updateAutoTitleTx(ctx, tx, internalID, rawTitle)
	if err != nil {
		return false, err
	}
	tagsChanged, err := applyAutoTagsTx(ctx, tx, internalID, autoTags, tagCache)
	if err != nil {
		return false, err
	}
	if titleChanged || tagsChanged {
		return true, syncer.sync(ctx, internalID)
	}
	return false, nil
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
	return s.purgeMissingWhere(ctx, `SELECT id, public_id FROM archives WHERE missing_since > 0 AND missing_since <= ?`, cutoff)
}

// PurgeAllMissing permanently removes all archives currently marked missing and returns their public IDs.
func (s *Store) PurgeAllMissing(ctx context.Context) ([]string, error) {
	return s.purgeMissingWhere(ctx, `SELECT id, public_id FROM archives WHERE missing_since > 0`)
}

// PurgeMissingByIDs permanently removes specific missing archives by public ID.
// Active archives (missing_since = 0) are never affected.
func (s *Store) PurgeMissingByIDs(ctx context.Context, publicIDs []string) ([]string, error) {
	if len(publicIDs) == 0 {
		return nil, nil
	}
	seen := make(map[string]struct{}, len(publicIDs))
	dedup := make([]string, 0, len(publicIDs))
	for _, id := range publicIDs {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		dedup = append(dedup, id)
	}
	if len(dedup) == 0 {
		return nil, nil
	}

	var purgedIDs []string
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		for start := 0; start < len(dedup); start += sqlInChunkSize {
			chunk := dedup[start:min(start+sqlInChunkSize, len(dedup))]
			ph, phArgs := stringArgsInClause(chunk)
			rows, err := tx.QueryContext(ctx, `SELECT id, public_id FROM archives WHERE public_id IN (`+ph+`) AND missing_since > 0`, phArgs...)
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
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()
			for _, t := range targets {
				if err := deleteArchiveRowTx(ctx, tx, t.id); err != nil {
					return err
				}
				purgedIDs = append(purgedIDs, t.pubID)
			}
		}
		return nil
	})
	return purgedIDs, err
}

func (s *Store) purgeMissingWhere(ctx context.Context, query string, args ...any) ([]string, error) {
	var purgedIDs []string
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, query, args...)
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
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		if len(targets) == 0 {
			return nil
		}
		purgedIDs = make([]string, 0, len(targets))
		for _, t := range targets {
			if err := deleteArchiveRowTx(ctx, tx, t.id); err != nil {
				return err
			}
			purgedIDs = append(purgedIDs, t.pubID)
		}
		return nil
	})
	return purgedIDs, err
}

// ListMissingRecords returns all archives currently marked missing, newest-missing first.
func (s *Store) ListMissingRecords(ctx context.Context) ([]ArchiveRecord, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT `+archiveSelectCols+`
		FROM archives
		WHERE missing_since > 0
		ORDER BY missing_since DESC, id DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanArchiveRecords(rows)
}

// SystemDBSnapshot captures summary counters and public ID sets within a single read transaction.
type SystemDBSnapshot struct {
	Summary   LibrarySummary
	ActiveIDs map[string]struct{}
	AllIDs    map[string]struct{}
}

// GetSystemDBSnapshot returns consistent library counts and public ID sets from one WAL snapshot.
func (s *Store) GetSystemDBSnapshot(ctx context.Context) (SystemDBSnapshot, error) {
	var snap SystemDBSnapshot
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		var err error
		if snap.Summary, err = getLibrarySummaryTx(ctx, tx); err != nil {
			return err
		}
		snap.ActiveIDs, snap.AllIDs, err = listPublicIDSetsTx(ctx, tx)
		return err
	})
	return snap, err
}

// GetLibrarySummary returns active/missing counts and total pages read in a single scan.
func (s *Store) GetLibrarySummary(ctx context.Context) (LibrarySummary, error) {
	return getLibrarySummaryTx(ctx, s.reader)
}

func getLibrarySummaryTx(ctx context.Context, q queryer) (LibrarySummary, error) {
	var sum LibrarySummary
	err := q.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN missing_since = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN missing_since > 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN missing_since = 0 THEN progress ELSE 0 END), 0)
		FROM archives
	`).Scan(&sum.ActiveArchives, &sum.MissingArchives, &sum.TotalPagesRead)
	return sum, err
}

// ListPublicIDSets returns the active (non-missing) public IDs and all stored public IDs.
func (s *Store) ListPublicIDSets(ctx context.Context) (active map[string]struct{}, all map[string]struct{}, err error) {
	return listPublicIDSetsTx(ctx, s.reader)
}

func listPublicIDSetsTx(ctx context.Context, q queryer) (active map[string]struct{}, all map[string]struct{}, err error) {
	rows, err := q.QueryContext(ctx, `SELECT public_id, missing_since FROM archives`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	active = make(map[string]struct{})
	all = make(map[string]struct{})
	for rows.Next() {
		var pubID string
		var missingSince int64
		if err := rows.Scan(&pubID, &missingSince); err != nil {
			return nil, nil, err
		}
		all[pubID] = struct{}{}
		if missingSince == 0 {
			active[pubID] = struct{}{}
		}
	}
	return active, all, rows.Err()
}
