package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"nana/internal/model"
)

// ListTankoubons returns tankoubons (paginated in SQL when page >= 0, page size = archivesPerPage).
func (s *Store) ListTankoubons(ctx context.Context, page int) (model.TankoubonListResponse, error) {
	var resp model.TankoubonListResponse
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		var total int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM tankoubons`).Scan(&total); err != nil {
			return err
		}
		resp.Total = total
		resp.Filtered = total

		if total == 0 {
			resp.Result = []model.Tankoubon{}
			return nil
		}

		query := `SELECT id, name, summary, tags_raw FROM tankoubons ORDER BY created_at ASC, name ASC`
		var args []any
		if page >= 0 {
			offset := page * s.archivesPerPage
			if offset >= total {
				resp.Result = []model.Tankoubon{}
				return nil
			}
			query += ` LIMIT ? OFFSET ?`
			args = append(args, s.archivesPerPage, offset)
		}

		rows, err := tx.QueryContext(ctx, query, args...)
		if err != nil {
			return err
		}
		items := make([]model.Tankoubon, 0)
		byID := make(map[string]int)
		tankIDs := make([]string, 0)
		for rows.Next() {
			var t model.Tankoubon
			if err := rows.Scan(&t.ID, &t.Name, &t.Summary, &t.TagsRaw); err != nil {
				rows.Close()
				return err
			}
			t.Tags = model.ParseTags(t.TagsRaw)
			t.Archives = []string{}
			byID[t.ID] = len(items)
			tankIDs = append(tankIDs, t.ID)
			items = append(items, t)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()

		for start := 0; start < len(tankIDs); start += sqlInChunkSize {
			chunk := tankIDs[start:min(start+sqlInChunkSize, len(tankIDs))]
			ph, phArgs := stringInClause(chunk)
			mRows, err := tx.QueryContext(ctx, `
				SELECT ta.tankoubon_id, a.public_id, a.progress
				FROM tankoubon_archives ta
				JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
				WHERE ta.tankoubon_id IN (`+ph+`)
				ORDER BY ta.position ASC, ta.archive_id ASC
			`, phArgs...)
			if err != nil {
				return err
			}
			for mRows.Next() {
				var tid, pubID string
				var prog int64
				if err := mRows.Scan(&tid, &pubID, &prog); err != nil {
					mRows.Close()
					return err
				}
				if idx, ok := byID[tid]; ok {
					items[idx].Archives = append(items[idx].Archives, pubID)
					items[idx].Progress += prog
				}
			}
			if err := mRows.Err(); err != nil {
				mRows.Close()
				return err
			}
			mRows.Close()
		}

		resp.Result = items
		return nil
	})
	return resp, err
}

// GetTankoubon returns a single tankoubon summary.
func (s *Store) GetTankoubon(ctx context.Context, id string) (model.Tankoubon, error) {
	var t model.Tankoubon
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `
			SELECT id, name, summary, tags_raw FROM tankoubons WHERE id = ?
		`, id).Scan(&t.ID, &t.Name, &t.Summary, &t.TagsRaw)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		t.Tags = model.ParseTags(t.TagsRaw)
		t.Archives = []string{}

		rows, err := tx.QueryContext(ctx, `
			SELECT a.public_id, a.progress
			FROM tankoubon_archives ta
			JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
			WHERE ta.tankoubon_id = ?
			ORDER BY ta.position ASC, ta.archive_id ASC
		`, id)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var pubID string
			var prog int64
			if err := rows.Scan(&pubID, &prog); err != nil {
				return err
			}
			t.Archives = append(t.Archives, pubID)
			t.Progress += prog
		}
		return rows.Err()
	})
	return t, err
}

// GetTankoubonFull returns a tankoubon with full Archive DTOs for its volumes.
func (s *Store) GetTankoubonFull(ctx context.Context, id string, page int) (model.TankoubonFull, error) {
	var t model.TankoubonFull
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `
			SELECT id, name, summary, tags_raw FROM tankoubons WHERE id = ?
		`, id).Scan(&t.ID, &t.Name, &t.Summary, &t.TagsRaw)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		t.Tags = model.ParseTags(t.TagsRaw)

		if err := tx.QueryRowContext(ctx, `
			SELECT COUNT(*), COALESCE(SUM(a.progress), 0)
			FROM tankoubon_archives ta
			JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
			WHERE ta.tankoubon_id = ?
		`, id).Scan(&t.Total, &t.Progress); err != nil {
			return err
		}
		t.Filtered = t.Total
		if t.Total == 0 {
			t.Archives = []model.Archive{}
			return nil
		}

		query := `
			SELECT ` + archiveSelectColsAliased + `
			FROM tankoubon_archives ta
			JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
			WHERE ta.tankoubon_id = ?
			ORDER BY ta.position ASC, a.title_sort_key ASC
		`
		args := []any{id}
		capHint := t.Total
		if page >= 0 {
			offset := page * s.archivesPerPage
			if offset >= t.Total {
				t.Archives = []model.Archive{}
				return nil
			}
			query += ` LIMIT ? OFFSET ?`
			args = append(args, s.archivesPerPage, offset)
			capHint = min(s.archivesPerPage, t.Total-offset)
		}

		rows, err := tx.QueryContext(ctx, query, args...)
		if err != nil {
			return err
		}
		recs, err := scanArchiveRecords(rows, capHint)
		rows.Close()
		if err != nil {
			return err
		}

		archives, err := hydrateArchiveRecords(ctx, tx, recs)
		if err != nil {
			return err
		}
		t.Archives = archives
		return nil
	})
	return t, err
}

// CreateTankoubon creates a new tankoubon and returns its ID.
func (s *Store) CreateTankoubon(ctx context.Context, id, name, summary, tagsRaw string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("%w: tankoubon name is required", ErrInvalidInput)
	}
	if id == "" {
		id = newPrefixedID("TANK_")
	}
	err := s.withWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO tankoubons (id, name, summary, tags_raw, created_at)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET name = excluded.name, summary = excluded.summary, tags_raw = excluded.tags_raw
		`, id, name, summary, tagsRaw, time.Now().Unix())
		return err
	})
	return id, err
}

// UpdateTankoubon updates metadata and optionally replaces the ordered member list.
func (s *Store) UpdateTankoubon(ctx context.Context, id string, name, summary, tagsRaw *string, archives *[]string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var curName, curSummary, curTags string
		err := tx.QueryRowContext(ctx, `SELECT name, summary, tags_raw FROM tankoubons WHERE id = ?`, id).
			Scan(&curName, &curSummary, &curTags)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if name != nil && strings.TrimSpace(*name) != "" {
			curName = strings.TrimSpace(*name)
		}
		if summary != nil {
			curSummary = *summary
		}
		if tagsRaw != nil {
			curTags = *tagsRaw
		}
		if _, err := tx.ExecContext(ctx, `UPDATE tankoubons SET name = ?, summary = ?, tags_raw = ? WHERE id = ?`, curName, curSummary, curTags, id); err != nil {
			return err
		}
		if archives != nil {
			if _, err := tx.ExecContext(ctx, `DELETE FROM tankoubon_archives WHERE tankoubon_id = ?`, id); err != nil {
				return err
			}
			for pos, pubID := range *archives {
				var arcID int64
				if err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ? AND missing_since = 0`, pubID).Scan(&arcID); err != nil {
					continue
				}
				if _, err := tx.ExecContext(ctx, `
					INSERT OR IGNORE INTO tankoubon_archives (tankoubon_id, archive_id, position) VALUES (?, ?, ?)
				`, id, arcID, pos); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// DeleteTankoubon removes a tankoubon (without deleting member archives).
func (s *Store) DeleteTankoubon(ctx context.Context, id string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM tankoubons WHERE id = ?`, id)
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

// AddArchiveToTankoubon appends an archive to a tankoubon.
func (s *Store) AddArchiveToTankoubon(ctx context.Context, tankID, archivePublicID string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM tankoubons WHERE id = ?`, tankID).Scan(&exists); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		var arcID int64
		if err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ? AND missing_since = 0`, archivePublicID).Scan(&arcID); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		var maxPos int
		_ = tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(position), -1) FROM tankoubon_archives WHERE tankoubon_id = ?`, tankID).Scan(&maxPos)
		_, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO tankoubon_archives (tankoubon_id, archive_id, position)
			VALUES (?, ?, ?)
		`, tankID, arcID, maxPos+1)
		return err
	})
}

// RemoveArchiveFromTankoubon removes an archive from a tankoubon.
func (s *Store) RemoveArchiveFromTankoubon(ctx context.Context, tankID, archivePublicID string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var arcID int64
		if err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ?`, archivePublicID).Scan(&arcID); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM tankoubon_archives WHERE tankoubon_id = ? AND archive_id = ?`, tankID, arcID)
		return err
	})
}

// GetArchiveTankoubons returns tankoubon IDs containing the archive.
func (s *Store) GetArchiveTankoubons(ctx context.Context, archivePublicID string) ([]string, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT ta.tankoubon_id
		FROM tankoubon_archives ta
		JOIN archives a ON a.id = ta.archive_id
		WHERE a.public_id = ? AND a.missing_since = 0
		ORDER BY ta.tankoubon_id ASC
	`, archivePublicID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]string, 0)
	for rows.Next() {
		var tid string
		if err := rows.Scan(&tid); err != nil {
			return nil, err
		}
		ids = append(ids, tid)
	}
	return ids, rows.Err()
}
