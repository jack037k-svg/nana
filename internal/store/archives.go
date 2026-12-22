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

const (
	archiveSelectCols = `id, public_id, relpath, fingerprint, file_size, file_mtime_ns,
		title, summary, extension, page_count, progress, is_new,
		last_read_at, added_at, thumb_page, thumb_hash, missing_since, favorited_at`

	archiveSelectColsAliased = `a.id, a.public_id, a.relpath, a.fingerprint, a.file_size, a.file_mtime_ns,
		a.title, a.summary, a.extension, a.page_count, a.progress, a.is_new,
		a.last_read_at, a.added_at, a.thumb_page, a.thumb_hash, a.missing_since, a.favorited_at`
)

type rowScanner interface {
	Scan(dest ...any) error
}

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
	FavoritedAt int64
}

func scanArchiveRecord(sc rowScanner) (ArchiveRecord, error) {
	var rec ArchiveRecord
	var isNewInt int
	if err := sc.Scan(
		&rec.InternalID, &rec.PublicID, &rec.RelPath, &rec.Fingerprint,
		&rec.FileSize, &rec.FileMtimeNs, &rec.Title, &rec.Summary,
		&rec.Extension, &rec.PageCount, &rec.Progress, &isNewInt,
		&rec.LastReadAt, &rec.AddedAt, &rec.ThumbPage, &rec.ThumbHash, &rec.MissingAt, &rec.FavoritedAt,
	); err != nil {
		return ArchiveRecord{}, err
	}
	rec.IsNew = isNewInt != 0
	return rec, nil
}

// Capacity grows via append; it is never sized from caller/request-derived values.
func scanArchiveRecords(rows *sql.Rows) ([]ArchiveRecord, error) {
	recs := make([]ArchiveRecord, 0)
	for rows.Next() {
		rec, err := scanArchiveRecord(rows)
		if err != nil {
			return nil, err
		}
		recs = append(recs, rec)
	}
	return recs, rows.Err()
}

func (r ArchiveRecord) toModel(tags []model.Tag, hiddenTags []model.Tag, toc []model.TocEntry) model.Archive {
	if tags == nil {
		tags = []model.Tag{}
	}
	if hiddenTags == nil {
		hiddenTags = []model.Tag{}
	}
	if toc == nil {
		toc = []model.TocEntry{}
	}
	return model.Archive{
		ID:           r.PublicID,
		Title:        r.Title,
		Filename:     r.RelPath,
		TagsRaw:      model.FormatTagsRaw(tags),
		Tags:         tags,
		HiddenTags:   hiddenTags,
		Summary:      r.Summary,
		IsNew:        r.IsNew,
		IsFavorite:   r.FavoritedAt > 0,
		FavoritedAt:  r.FavoritedAt,
		Extension:    r.Extension,
		Progress:     r.Progress,
		PageCount:    r.PageCount,
		LastReadTime: r.LastReadAt,
		Size:         r.FileSize,
		Toc:          toc,
	}
}

func hydrateArchiveRecords(ctx context.Context, q queryer, recs []ArchiveRecord, includeHiddenTags bool) ([]model.Archive, error) {
	if len(recs) == 0 {
		return []model.Archive{}, nil
	}
	ids := make([]int64, len(recs))
	for i, rec := range recs {
		ids[i] = rec.InternalID
	}
	tagsMap, hiddenTagsMap, err := loadTagsForArchives(ctx, q, ids, includeHiddenTags)
	if err != nil {
		return nil, err
	}
	tocMap, err := loadTocForArchives(ctx, q, ids)
	if err != nil {
		return nil, err
	}
	out := make([]model.Archive, len(recs))
	for i, rec := range recs {
		var hiddenTags []model.Tag
		if includeHiddenTags {
			hiddenTags = hiddenTagsMap[rec.InternalID]
		}
		out[i] = rec.toModel(tagsMap[rec.InternalID], hiddenTags, tocMap[rec.InternalID])
	}
	return out, nil
}

func deleteArchiveRowTx(ctx context.Context, tx *sql.Tx, internalID int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM archives_fts WHERE rowid = ?`, internalID); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM archives WHERE id = ?`, internalID)
	return err
}

// GetArchiveRecord returns the internal + external metadata for a public ID.
func (s *Store) GetArchiveRecord(ctx context.Context, publicID string) (ArchiveRecord, error) {
	rec, err := scanArchiveRecord(s.reader.QueryRowContext(ctx, `
		SELECT `+archiveSelectCols+`
		FROM archives
		WHERE public_id = ? AND missing_since = 0
	`, publicID))
	if errors.Is(err, sql.ErrNoRows) {
		return ArchiveRecord{}, ErrNotFound
	}
	return rec, err
}

// GetArchive returns the full API model.Archive including tags and TOC.
func (s *Store) GetArchive(ctx context.Context, publicID string) (model.Archive, error) {
	var out model.Archive
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		rec, err := scanArchiveRecord(tx.QueryRowContext(ctx, `
			SELECT `+archiveSelectCols+`
			FROM archives
			WHERE public_id = ? AND missing_since = 0
		`, publicID))
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		items, err := hydrateArchiveRecords(ctx, tx, []ArchiveRecord{rec}, true)
		if err != nil {
			return err
		}
		out = items[0]
		return nil
	})
	return out, err
}

// ListAllActiveRecords returns all non-missing archives (for batch thumbs / rule reapply).
func (s *Store) ListAllActiveRecords(ctx context.Context) ([]ArchiveRecord, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT `+archiveSelectCols+`
		FROM archives
		WHERE missing_since = 0
		ORDER BY id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanArchiveRecords(rows)
}

func loadArchivesByIDs(ctx context.Context, q queryer, ids []int64) (map[int64]ArchiveRecord, error) {
	recByID := make(map[int64]ArchiveRecord, len(ids))
	if len(ids) == 0 {
		return recByID, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		ph, phArgs := int64InClause(chunk)
		rows, err := q.QueryContext(ctx, `
			SELECT `+archiveSelectCols+`
			FROM archives WHERE id IN (`+ph+`)
		`, phArgs...)
		if err != nil {
			return nil, err
		}
		recs, err := scanArchiveRecords(rows)
		rows.Close()
		if err != nil {
			return nil, err
		}
		for _, rec := range recs {
			recByID[rec.InternalID] = rec
		}
	}
	return recByID, nil
}

func loadTocForArchives(ctx context.Context, q queryer, ids []int64) (map[int64][]model.TocEntry, error) {
	result := make(map[int64][]model.TocEntry, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		placeholders, args := int64InClause(chunk)
		rows, err := q.QueryContext(ctx, `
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

// ActiveRuleTarget holds the minimal fields needed to reapply path rules.
type ActiveRuleTarget struct {
	InternalID int64
	RelPath    string
}

// ListActiveRuleTargets returns minimal projections for all non-missing archives.
func (s *Store) ListActiveRuleTargets(ctx context.Context) ([]ActiveRuleTarget, error) {
	rows, err := s.reader.QueryContext(ctx, `SELECT id, relpath FROM archives WHERE missing_since = 0 ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ActiveRuleTarget, 0)
	for rows.Next() {
		var t ActiveRuleTarget
		if err := rows.Scan(&t.InternalID, &t.RelPath); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// ActiveThumbTarget holds the minimal fields needed for batch cover regeneration.
type ActiveThumbTarget struct {
	PublicID  string
	RelPath   string
	Title     string
	ThumbPage int
}

// ListActiveThumbTargets returns minimal projections for all non-missing archives.
func (s *Store) ListActiveThumbTargets(ctx context.Context) ([]ActiveThumbTarget, error) {
	rows, err := s.reader.QueryContext(ctx, `SELECT public_id, relpath, title, thumb_page FROM archives WHERE missing_since = 0 ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ActiveThumbTarget, 0)
	for rows.Next() {
		var t ActiveThumbTarget
		if err := rows.Scan(&t.PublicID, &t.RelPath, &t.Title, &t.ThumbPage); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// UpdateArchiveMetadata updates title, summary, and/or manual tags while preserving auto-tag suppression semantics.
func (s *Store) UpdateArchiveMetadata(ctx context.Context, publicID string, title, tagsRaw, summary *string) error {
	patch := ArchivePatch{
		Title:   title,
		Summary: summary,
	}
	if tagsRaw != nil {
		patch.HasTags = true
		patch.Tags = model.ParseTags(*tagsRaw)
	}
	return s.PatchArchive(ctx, publicID, patch)
}

// addedAtFromTags derives added_at from a date_added tag (if present and valid),
// matching the raw-string tag path in UpdateArchiveMetadata.
func addedAtFromTags(tags []model.Tag, curAddedAt int64) int64 {
	newAddedAt := curAddedAt
	for _, t := range tags {
		if t.Namespace == "date_added" {
			if ts, parseErr := strconv.ParseInt(strings.TrimSpace(t.Text), 10, 64); parseErr == nil && ts > 0 {
				newAddedAt = ts
			}
		}
	}
	return newAddedAt
}

// ArchivePatch describes an atomic partial update of one archive.
// Pointer fields left nil are unchanged; Tags only applies when HasTags is true
// (an empty non-nil replacement clears visible tags).
type ArchivePatch struct {
	Title      *string
	Summary    *string
	Tags       []model.Tag
	HasTags    bool
	Progress   *int64
	IsNew      *bool
	IsFavorite *bool
}

// PatchArchive applies an ArchivePatch in a single coalesced UPDATE transaction.
func (s *Store) PatchArchive(ctx context.Context, publicID string, p ArchivePatch) error {
	return s.execWriteTx(ctx, p.HasTags, func(tx *sql.Tx) error {
		var internalID, curAddedAt, curFavoritedAt int64
		var curTitle, curTitleSource, curSummary string
		err := tx.QueryRowContext(ctx, `SELECT id, title, title_source, summary, added_at, favorited_at FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).
			Scan(&internalID, &curTitle, &curTitleSource, &curSummary, &curAddedAt, &curFavoritedAt)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}

		var setCols []string
		var setArgs []any
		touchFTS := false

		if p.Title != nil {
			if trimmed := strings.TrimSpace(*p.Title); trimmed != "" && trimmed != curTitle {
				setCols = append(setCols, "title = ?", "title_sort_key = ?", "title_source = ?")
				setArgs = append(setArgs, trimmed, model.NaturalSortKey(trimmed), "manual")
				touchFTS = true
			}
		}
		if p.Summary != nil && *p.Summary != curSummary {
			setCols = append(setCols, "summary = ?")
			setArgs = append(setArgs, *p.Summary)
			touchFTS = true
		}
		if p.HasTags {
			newAddedAt := addedAtFromTags(p.Tags, curAddedAt)
			if err := replaceUserTagsTx(ctx, tx, internalID, p.Tags, nil); err != nil {
				return err
			}
			if newAddedAt != curAddedAt {
				setCols = append(setCols, "added_at = ?")
				setArgs = append(setArgs, newAddedAt)
			}
			touchFTS = true
		}

		isNewSet := false
		if p.Progress != nil {
			page := max(*p.Progress, 0)
			setCols = append(setCols, "progress = ?", "last_read_at = ?")
			setArgs = append(setArgs, page, time.Now().Unix())
			if p.IsNew == nil {
				setCols = append(setCols, "is_new = 0")
				isNewSet = true
			}
		}
		if p.IsNew != nil && !isNewSet {
			flag := int64(0)
			if *p.IsNew {
				flag = 1
			}
			setCols = append(setCols, "is_new = ?")
			setArgs = append(setArgs, flag)
		}
		if p.IsFavorite != nil {
			favoritedAt := int64(0)
			if *p.IsFavorite && curFavoritedAt > 0 {
				favoritedAt = curFavoritedAt
			} else if *p.IsFavorite {
				favoritedAt = time.Now().Unix()
			}
			if favoritedAt != curFavoritedAt {
				setCols = append(setCols, "favorited_at = ?")
				setArgs = append(setArgs, favoritedAt)
			}
		}

		if len(setCols) > 0 {
			setArgs = append(setArgs, internalID)
			if _, err := tx.ExecContext(ctx, `UPDATE archives SET `+strings.Join(setCols, ", ")+` WHERE id = ?`, setArgs...); err != nil {
				return err
			}
		}
		if touchFTS {
			return syncArchiveFTSTx(ctx, tx, internalID)
		}
		return nil
	})
}

// DeleteArchive removes an active archive from SQLite and returns its relative path for file removal.
func (s *Store) DeleteArchive(ctx context.Context, publicID string) (string, error) {
	var relPath string
	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		var internalID int64
		err := tx.QueryRowContext(ctx, `SELECT id, relpath FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).Scan(&internalID, &relPath)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		return deleteArchiveRowTx(ctx, tx, internalID)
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

// SetFavorite sets or clears an archive's favorite status and returns the resulting favorited_at timestamp.
func (s *Store) SetFavorite(ctx context.Context, publicID string, favorite bool) (int64, error) {
	var favoritedAt int64
	err := s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var cur int64
		err := tx.QueryRowContext(ctx, `SELECT favorited_at FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).Scan(&cur)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if favorite {
			if cur > 0 {
				favoritedAt = cur
				return nil
			}
			favoritedAt = time.Now().Unix()
		} else {
			favoritedAt = 0
		}
		_, err = tx.ExecContext(ctx, `UPDATE archives SET favorited_at = ? WHERE public_id = ? AND missing_since = 0`, favoritedAt, publicID)
		return err
	})
	return favoritedAt, err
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
		return fmt.Errorf("%w: page must be >= 1", ErrInvalidInput)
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
