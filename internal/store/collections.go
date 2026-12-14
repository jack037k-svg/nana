package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"nana/internal/model"
)

const bookmarkLinkSettingKey = "bookmark_link"

// --- Categories & Bookmark Link ---

// ListCategories returns all static and dynamic categories with their member archive public IDs.
func (s *Store) ListCategories(ctx context.Context) ([]model.Category, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT id, name, pinned, search
		FROM categories
		ORDER BY pinned DESC, created_at ASC, name ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	cats := make([]model.Category, 0)
	byID := make(map[string]int)
	for rows.Next() {
		var c model.Category
		var pinnedInt int
		if err := rows.Scan(&c.ID, &c.Name, &pinnedInt, &c.Search); err != nil {
			return nil, err
		}
		c.Pinned = pinnedInt != 0
		c.Search = strings.TrimSpace(c.Search)
		c.Dynamic = c.Search != ""
		c.Archives = []string{}
		byID[c.ID] = len(cats)
		cats = append(cats, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(cats) == 0 {
		return cats, nil
	}

	mRows, err := s.reader.QueryContext(ctx, `
		SELECT ca.category_id, a.public_id
		FROM category_archives ca
		JOIN archives a ON a.id = ca.archive_id AND a.missing_since = 0
		ORDER BY ca.added_at ASC, a.id ASC
	`)
	if err != nil {
		return nil, err
	}
	defer mRows.Close()
	for mRows.Next() {
		var cid, pubID string
		if err := mRows.Scan(&cid, &pubID); err != nil {
			return nil, err
		}
		if idx, ok := byID[cid]; ok {
			cats[idx].Archives = append(cats[idx].Archives, pubID)
		}
	}
	return cats, mRows.Err()
}

// GetCategory returns one category by ID.
func (s *Store) GetCategory(ctx context.Context, id string) (model.Category, error) {
	var c model.Category
	var pinnedInt int
	err := s.reader.QueryRowContext(ctx, `
		SELECT id, name, pinned, search FROM categories WHERE id = ?
	`, id).Scan(&c.ID, &c.Name, &pinnedInt, &c.Search)
	if errors.Is(err, sql.ErrNoRows) {
		return model.Category{}, ErrNotFound
	}
	if err != nil {
		return model.Category{}, err
	}
	c.Pinned = pinnedInt != 0
	c.Search = strings.TrimSpace(c.Search)
	c.Dynamic = c.Search != ""
	c.Archives = []string{}

	rows, err := s.reader.QueryContext(ctx, `
		SELECT a.public_id
		FROM category_archives ca
		JOIN archives a ON a.id = ca.archive_id AND a.missing_since = 0
		WHERE ca.category_id = ?
		ORDER BY ca.added_at ASC, a.id ASC
	`, id)
	if err != nil {
		return model.Category{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var pubID string
		if err := rows.Scan(&pubID); err != nil {
			return model.Category{}, err
		}
		c.Archives = append(c.Archives, pubID)
	}
	return c, rows.Err()
}

// CreateCategory inserts a new category and returns its ID.
func (s *Store) CreateCategory(ctx context.Context, id, name, search string, pinned bool) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("category name is required")
	}
	if id == "" {
		id = newPrefixedID("SET_")
	}
	pinnedInt := 0
	if pinned {
		pinnedInt = 1
	}
	err := s.withWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			INSERT INTO categories (id, name, pinned, search, created_at)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET name = excluded.name, pinned = excluded.pinned, search = excluded.search
		`, id, name, pinnedInt, strings.TrimSpace(search), time.Now().Unix())
		return err
	})
	return id, err
}

// UpdateCategory updates name, search query, and pinned flag of a category.
func (s *Store) UpdateCategory(ctx context.Context, id string, name, search *string, pinned *bool) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var curName, curSearch string
		var curPinned int
		err := tx.QueryRowContext(ctx, `SELECT name, search, pinned FROM categories WHERE id = ?`, id).
			Scan(&curName, &curSearch, &curPinned)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if name != nil && strings.TrimSpace(*name) != "" {
			curName = strings.TrimSpace(*name)
		}
		if search != nil {
			curSearch = strings.TrimSpace(*search)
		}
		if pinned != nil {
			if *pinned {
				curPinned = 1
			} else {
				curPinned = 0
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE categories SET name = ?, search = ?, pinned = ? WHERE id = ?`, curName, curSearch, curPinned, id)
		return err
	})
}

// DeleteCategory deletes a category and clears bookmark_link if it pointed to it.
func (s *Store) DeleteCategory(ctx context.Context, id string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM categories WHERE id = ?`, id)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			return ErrNotFound
		}
		_, _ = tx.ExecContext(ctx, `DELETE FROM app_settings WHERE key = ? AND value = ?`, bookmarkLinkSettingKey, id)
		return nil
	})
}

// AddArchiveToCategory adds an archive to a static category.
func (s *Store) AddArchiveToCategory(ctx context.Context, catID, archivePublicID string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM categories WHERE id = ?`, catID).Scan(&exists); err != nil {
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
		_, err := tx.ExecContext(ctx, `
			INSERT OR IGNORE INTO category_archives (category_id, archive_id, added_at)
			VALUES (?, ?, ?)
		`, catID, arcID, time.Now().Unix())
		return err
	})
}

// RemoveArchiveFromCategory removes an archive from a static category.
func (s *Store) RemoveArchiveFromCategory(ctx context.Context, catID, archivePublicID string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var arcID int64
		if err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ?`, archivePublicID).Scan(&arcID); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		_, err := tx.ExecContext(ctx, `DELETE FROM category_archives WHERE category_id = ? AND archive_id = ?`, catID, arcID)
		return err
	})
}

// GetArchiveCategories returns static categories containing the archive.
func (s *Store) GetArchiveCategories(ctx context.Context, archivePublicID string) ([]model.Category, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT c.id, c.name, c.pinned, c.search
		FROM categories c
		JOIN category_archives ca ON ca.category_id = c.id
		JOIN archives a ON a.id = ca.archive_id
		WHERE a.public_id = ? AND a.missing_since = 0
		ORDER BY c.pinned DESC, c.name ASC
	`, archivePublicID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	cats := make([]model.Category, 0)
	for rows.Next() {
		var c model.Category
		var pinnedInt int
		if err := rows.Scan(&c.ID, &c.Name, &pinnedInt, &c.Search); err != nil {
			return nil, err
		}
		c.Pinned = pinnedInt != 0
		c.Dynamic = strings.TrimSpace(c.Search) != ""
		c.Archives = []string{}
		cats = append(cats, c)
	}
	return cats, rows.Err()
}

// GetBookmarkLink returns the category ID linked to favorites/bookmarks.
func (s *Store) GetBookmarkLink(ctx context.Context) (string, error) {
	var val string
	err := s.reader.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = ?`, bookmarkLinkSettingKey).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return val, err
}

// SetBookmarkLink links a category ID as the bookmark/favorites category.
func (s *Store) SetBookmarkLink(ctx context.Context, catID string) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT 1 FROM categories WHERE id = ?`, catID).Scan(&exists); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO app_settings (key, value) VALUES (?, ?)
			ON CONFLICT(key) DO UPDATE SET value = excluded.value
		`, bookmarkLinkSettingKey, catID)
		return err
	})
}

// ClearBookmarkLink removes the bookmark link setting.
func (s *Store) ClearBookmarkLink(ctx context.Context) error {
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM app_settings WHERE key = ?`, bookmarkLinkSettingKey)
		return err
	})
}

// --- Tankoubons ---

// ListTankoubons returns all tankoubons (paginated if page >= 0, page size 100).
func (s *Store) ListTankoubons(ctx context.Context, page int) (model.TankoubonListResponse, error) {
	rows, err := s.reader.QueryContext(ctx, `
		SELECT id, name, summary, tags_raw
		FROM tankoubons
		ORDER BY created_at ASC, name ASC
	`)
	if err != nil {
		return model.TankoubonListResponse{}, err
	}
	defer rows.Close()

	all := make([]model.Tankoubon, 0)
	byID := make(map[string]int)
	for rows.Next() {
		var t model.Tankoubon
		if err := rows.Scan(&t.ID, &t.Name, &t.Summary, &t.TagsRaw); err != nil {
			return model.TankoubonListResponse{}, err
		}
		t.Tags = model.ParseTags(t.TagsRaw)
		t.Archives = []string{}
		byID[t.ID] = len(all)
		all = append(all, t)
	}
	if err := rows.Err(); err != nil {
		return model.TankoubonListResponse{}, err
	}

	if len(all) > 0 {
		mRows, err := s.reader.QueryContext(ctx, `
			SELECT ta.tankoubon_id, a.public_id, a.progress
			FROM tankoubon_archives ta
			JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
			ORDER BY ta.position ASC, ta.archive_id ASC
		`)
		if err != nil {
			return model.TankoubonListResponse{}, err
		}
		defer mRows.Close()
		for mRows.Next() {
			var tid, pubID string
			var prog int64
			if err := mRows.Scan(&tid, &pubID, &prog); err != nil {
				return model.TankoubonListResponse{}, err
			}
			if idx, ok := byID[tid]; ok {
				all[idx].Archives = append(all[idx].Archives, pubID)
				all[idx].Progress += prog
			}
		}
		if err := mRows.Err(); err != nil {
			return model.TankoubonListResponse{}, err
		}
	}

	total := len(all)
	if page >= 0 {
		pageSize := s.archivesPerPage
		start := page * pageSize
		if start >= len(all) {
			all = []model.Tankoubon{}
		} else {
			end := min(start+pageSize, len(all))
			all = all[start:end]
		}
	}

	return model.TankoubonListResponse{
		Result:   all,
		Total:    total,
		Filtered: total,
	}, nil
}

// GetTankoubon returns a single tankoubon summary.
func (s *Store) GetTankoubon(ctx context.Context, id string) (model.Tankoubon, error) {
	var t model.Tankoubon
	err := s.reader.QueryRowContext(ctx, `
		SELECT id, name, summary, tags_raw FROM tankoubons WHERE id = ?
	`, id).Scan(&t.ID, &t.Name, &t.Summary, &t.TagsRaw)
	if errors.Is(err, sql.ErrNoRows) {
		return model.Tankoubon{}, ErrNotFound
	}
	if err != nil {
		return model.Tankoubon{}, err
	}
	t.Tags = model.ParseTags(t.TagsRaw)
	t.Archives = []string{}

	rows, err := s.reader.QueryContext(ctx, `
		SELECT a.public_id, a.progress
		FROM tankoubon_archives ta
		JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
		WHERE ta.tankoubon_id = ?
		ORDER BY ta.position ASC, ta.archive_id ASC
	`, id)
	if err != nil {
		return model.Tankoubon{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var pubID string
		var prog int64
		if err := rows.Scan(&pubID, &prog); err != nil {
			return model.Tankoubon{}, err
		}
		t.Archives = append(t.Archives, pubID)
		t.Progress += prog
	}
	return t, rows.Err()
}

// GetTankoubonFull returns a tankoubon with full Archive DTOs for its volumes.
func (s *Store) GetTankoubonFull(ctx context.Context, id string, page int) (model.TankoubonFull, error) {
	var t model.TankoubonFull
	err := s.reader.QueryRowContext(ctx, `
		SELECT id, name, summary, tags_raw FROM tankoubons WHERE id = ?
	`, id).Scan(&t.ID, &t.Name, &t.Summary, &t.TagsRaw)
	if errors.Is(err, sql.ErrNoRows) {
		return model.TankoubonFull{}, ErrNotFound
	}
	if err != nil {
		return model.TankoubonFull{}, err
	}
	t.Tags = model.ParseTags(t.TagsRaw)

	rows, err := s.reader.QueryContext(ctx, `
		SELECT a.id, a.public_id, a.relpath, a.fingerprint, a.file_size, a.file_mtime_ns,
		       a.title, a.summary, a.extension, a.page_count, a.progress, a.is_new,
		       a.last_read_at, a.added_at, a.thumb_page, a.thumb_hash, a.missing_since
		FROM tankoubon_archives ta
		JOIN archives a ON a.id = ta.archive_id AND a.missing_since = 0
		WHERE ta.tankoubon_id = ?
		ORDER BY ta.position ASC, a.title_sort_key ASC
	`, id)
	if err != nil {
		return model.TankoubonFull{}, err
	}
	defer rows.Close()

	var recs []ArchiveRecord
	var internalIDs []int64
	for rows.Next() {
		var rec ArchiveRecord
		var isNewInt int
		if err := rows.Scan(
			&rec.InternalID, &rec.PublicID, &rec.RelPath, &rec.Fingerprint,
			&rec.FileSize, &rec.FileMtimeNs, &rec.Title, &rec.Summary,
			&rec.Extension, &rec.PageCount, &rec.Progress, &isNewInt,
			&rec.LastReadAt, &rec.AddedAt, &rec.ThumbPage, &rec.ThumbHash, &rec.MissingAt,
		); err != nil {
			return model.TankoubonFull{}, err
		}
		rec.IsNew = isNewInt != 0
		t.Progress += rec.Progress
		recs = append(recs, rec)
		internalIDs = append(internalIDs, rec.InternalID)
	}
	if err := rows.Err(); err != nil {
		return model.TankoubonFull{}, err
	}

	tagsMap, err := s.loadTagsForArchives(ctx, internalIDs)
	if err != nil {
		return model.TankoubonFull{}, err
	}
	tocMap, err := s.loadTocForArchives(ctx, internalIDs)
	if err != nil {
		return model.TankoubonFull{}, err
	}

	allArchives := make([]model.Archive, 0, len(recs))
	for _, rec := range recs {
		allArchives = append(allArchives, rec.toModel(tagsMap[rec.InternalID], tocMap[rec.InternalID]))
	}
	t.Total = len(allArchives)
	t.Filtered = len(allArchives)

	if page >= 0 && len(allArchives) > 0 {
		pageSize := s.archivesPerPage
		start := page * pageSize
		if start >= len(allArchives) {
			t.Archives = []model.Archive{}
		} else {
			t.Archives = allArchives[start:min(start+pageSize, len(allArchives))]
		}
	} else {
		t.Archives = allArchives
	}
	return t, nil
}

// CreateTankoubon creates a new tankoubon and returns its ID.
func (s *Store) CreateTankoubon(ctx context.Context, id, name, summary, tagsRaw string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("tankoubon name is required")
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
