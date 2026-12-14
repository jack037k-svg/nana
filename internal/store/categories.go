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

const bookmarkLinkSettingKey = "bookmark_link"

// ListCategories returns all static and dynamic categories with their member archive public IDs.
func (s *Store) ListCategories(ctx context.Context) ([]model.Category, error) {
	var cats []model.Category
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `
			SELECT id, name, pinned, search
			FROM categories
			ORDER BY pinned DESC, created_at ASC, name ASC
		`)
		if err != nil {
			return err
		}
		cats = make([]model.Category, 0)
		byID := make(map[string]int)
		for rows.Next() {
			var c model.Category
			var pinnedInt int
			if err := rows.Scan(&c.ID, &c.Name, &pinnedInt, &c.Search); err != nil {
				rows.Close()
				return err
			}
			c.Pinned = pinnedInt != 0
			c.Search = strings.TrimSpace(c.Search)
			c.Dynamic = c.Search != ""
			c.Archives = []string{}
			byID[c.ID] = len(cats)
			cats = append(cats, c)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()

		if len(cats) == 0 {
			return nil
		}

		mRows, err := tx.QueryContext(ctx, `
			SELECT ca.category_id, a.public_id
			FROM category_archives ca
			JOIN archives a ON a.id = ca.archive_id AND a.missing_since = 0
			ORDER BY ca.added_at ASC, a.id ASC
		`)
		if err != nil {
			return err
		}
		defer mRows.Close()
		for mRows.Next() {
			var cid, pubID string
			if err := mRows.Scan(&cid, &pubID); err != nil {
				return err
			}
			if idx, ok := byID[cid]; ok {
				cats[idx].Archives = append(cats[idx].Archives, pubID)
			}
		}
		return mRows.Err()
	})
	return cats, err
}

// GetCategory returns one category by ID.
func (s *Store) GetCategory(ctx context.Context, id string) (model.Category, error) {
	var c model.Category
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		var pinnedInt int
		err := tx.QueryRowContext(ctx, `
			SELECT id, name, pinned, search FROM categories WHERE id = ?
		`, id).Scan(&c.ID, &c.Name, &pinnedInt, &c.Search)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		c.Pinned = pinnedInt != 0
		c.Search = strings.TrimSpace(c.Search)
		c.Dynamic = c.Search != ""
		c.Archives = []string{}

		rows, err := tx.QueryContext(ctx, `
			SELECT a.public_id
			FROM category_archives ca
			JOIN archives a ON a.id = ca.archive_id AND a.missing_since = 0
			WHERE ca.category_id = ?
			ORDER BY ca.added_at ASC, a.id ASC
		`, id)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var pubID string
			if err := rows.Scan(&pubID); err != nil {
				return err
			}
			c.Archives = append(c.Archives, pubID)
		}
		return rows.Err()
	})
	return c, err
}

// CreateCategory inserts a new category and returns its ID.
func (s *Store) CreateCategory(ctx context.Context, id, name, search string, pinned bool) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", fmt.Errorf("%w: category name is required", ErrInvalidInput)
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
