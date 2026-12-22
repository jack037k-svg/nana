package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"
)

const (
	currentSchemaVersion      = 2
	migrationProgressInterval = 10 * time.Second
	migrationFTSChunkSize     = 200
	migrationSingleTxMaxIDs   = 500
	tagVisCursorKey           = "tags_hidden_v1_cursor"
)

func migrate(db *sql.DB, log *slog.Logger) error {
	var ver int
	{
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		err := db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&ver)
		cancel()
		if err != nil {
			return fmt.Errorf("read user_version: %w", err)
		}
	}

	if ver >= currentSchemaVersion {
		log.Debug("database migration skipped", "migration", "tags_hidden_v1", "reason", "already_applied")
		return nil
	}

	if ver < 1 {
		if err := migrateToV1(db, log); err != nil {
			return err
		}
	}
	if ver < 2 {
		if err := migrateToV2(db, log); err != nil {
			return err
		}
	}

	// Populate/refresh planner statistics with a fresh context so long migrations
	// never leave PRAGMA optimize running on an expired deadline.
	optCtx, optCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer optCancel()
	if _, err := db.ExecContext(optCtx, `PRAGMA optimize(0x10002);`); err != nil {
		_, _ = db.ExecContext(optCtx, `PRAGMA optimize;`)
	}
	return nil
}

func migrateToV1(db *sql.DB, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	if _, err := db.ExecContext(ctx, schemaSQL); err != nil {
		cancel()
		return err
	}
	if err := ensureColumn(ctx, db, "archives", "title_source", "TEXT NOT NULL DEFAULT 'auto'"); err != nil {
		cancel()
		return err
	}
	if err := ensureColumn(ctx, db, "archives", "favorited_at", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		cancel()
		return err
	}
	if err := ensureColumn(ctx, db, "archives", "artist_sort_key", "TEXT NOT NULL DEFAULT ''"); err != nil {
		cancel()
		return err
	}
	if _, err := db.ExecContext(ctx, `
		CREATE INDEX IF NOT EXISTS idx_archives_active_favorited
		ON archives(favorited_at DESC, title_sort_key ASC, id ASC)
		WHERE missing_since = 0 AND favorited_at > 0;
	`); err != nil {
		cancel()
		return err
	}
	if err := migrateLegacyBookmarksAndDropOldTables(ctx, db); err != nil {
		cancel()
		return err
	}
	cancel()

	if err := migrateTagVisibility(db, log); err != nil {
		return err
	}

	vCtx, vCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer vCancel()
	_, err := db.ExecContext(vCtx, `PRAGMA user_version = 1`)
	return err
}

func migrateToV2(db *sql.DB, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	if err := ensureColumn(ctx, db, "archives", "artist_sort_key", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmts := []string{
		`DROP INDEX IF EXISTS idx_tags_ns_lower`,
		`CREATE INDEX IF NOT EXISTS idx_tag_aliases_lower ON tag_aliases(alias_name_lower)`,
		`CREATE INDEX IF NOT EXISTS idx_archives_active_favorited ON archives(favorited_at DESC, title_sort_key ASC, id ASC) WHERE missing_since = 0 AND favorited_at > 0`,
		`CREATE INDEX IF NOT EXISTS idx_archives_active_artist ON archives(artist_sort_key ASC, title_sort_key ASC, id ASC) WHERE missing_since = 0`,
		`UPDATE archives SET artist_sort_key = COALESCE((
			SELECT t.name_lower
			FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id = archives.id
			  AND at.source <> 'suppressed'
			  AND t.namespace = 'artist'
			  AND t.is_hidden = 0
			ORDER BY t.name_lower ASC
			LIMIT 1
		), '')`,
	}
	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `PRAGMA user_version = 2`); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	log.Debug("database migration complete", "migration", "schema_v2")
	return nil
}

// migrateTagVisibility adds tags.is_hidden, backfills initial visibility from
// tag provenance (auto/manual history stays visible, tagger-only becomes hidden),
// and rebuilds FTS rows only for archives linked to newly hidden tags.
// Large libraries (>500 affected archives) commit FTS rebuilds in bounded chunks
// using a resumable cursor in app_settings to stay within SQLite WASM memory limits.
func migrateTagVisibility(db *sql.DB, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	var done int
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM app_settings WHERE key = 'tags_hidden_v1')`).Scan(&done); err != nil {
		return err
	}
	if done != 0 {
		log.Debug("database migration skipped", "migration", "tags_hidden_v1", "reason", "already_applied")
		return nil
	}
	startedAt := time.Now()
	log.Info("database migration starting", "migration", "tags_hidden_v1")

	var resumeCursor int64
	var cursorStr string
	if err := db.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = ?`, tagVisCursorKey).Scan(&cursorStr); err == nil {
		resumeCursor, _ = strconv.ParseInt(strings.TrimSpace(cursorStr), 10, 64)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	hasHidden := false
	rows, err := tx.QueryContext(ctx, `PRAGMA table_info(tags)`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			rows.Close()
			return err
		}
		if strings.EqualFold(name, "is_hidden") {
			hasHidden = true
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	if !hasHidden {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE tags ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0`); err != nil {
			return err
		}
	}

	var hiddenTags int64
	if resumeCursor == 0 {
		res, err := tx.ExecContext(ctx, `
			UPDATE tags SET is_hidden = 1
			WHERE namespace <> 'date_added'
			  AND NOT EXISTS (
				SELECT 1 FROM archive_tags at
				WHERE at.tag_id = tags.id AND at.source IN ('auto', 'manual')
			  )`)
		if err != nil {
			return err
		}
		hiddenTags, _ = res.RowsAffected()
	}

	idRows, err := tx.QueryContext(ctx, `
		SELECT DISTINCT at.archive_id
		FROM archive_tags at
		JOIN tags t ON t.id = at.tag_id
		WHERE at.source <> 'suppressed' AND t.is_hidden = 1 AND at.archive_id > ?
		ORDER BY at.archive_id ASC`, resumeCursor)
	if err != nil {
		return err
	}
	var archiveIDs []int64
	for idRows.Next() {
		var id int64
		if err := idRows.Scan(&id); err != nil {
			idRows.Close()
			return err
		}
		archiveIDs = append(archiveIDs, id)
	}
	if err := idRows.Err(); err != nil {
		idRows.Close()
		return err
	}
	idRows.Close()

	log.Info("tag visibility backfill complete",
		"migration", "tags_hidden_v1",
		"hiddenTags", hiddenTags,
		"affectedArchives", len(archiveIDs),
		"duration", time.Since(startedAt).Round(time.Millisecond),
	)

	progress := &migrationProgress{
		logger:    log,
		migration: "tags_hidden_v1",
		total:     len(archiveIDs),
		startedAt: startedAt,
		lastLogAt: startedAt,
		interval:  migrationProgressInterval,
	}

	if len(archiveIDs) <= migrationSingleTxMaxIDs {
		syncer, err := newFTSSyncer(ctx, tx)
		if err != nil {
			return err
		}
		for i, id := range archiveIDs {
			if err := syncer.sync(ctx, id); err != nil {
				syncer.Close()
				return err
			}
			progress.report(i + 1)
		}
		syncer.Close()
		if _, err := tx.ExecContext(ctx, `DELETE FROM app_settings WHERE key = ?`, tagVisCursorKey); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('tags_hidden_v1', '1')`); err != nil {
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	} else {
		// Commit schema + tags.is_hidden first, then rebuild FTS in bounded chunks.
		if err := tx.Commit(); err != nil {
			return err
		}
		for start := 0; start < len(archiveIDs); start += migrationFTSChunkSize {
			end := min(start+migrationFTSChunkSize, len(archiveIDs))
			chunk := archiveIDs[start:end]
			ctxTx, err := db.BeginTx(ctx, nil)
			if err != nil {
				return err
			}
			syncer, err := newFTSSyncer(ctx, ctxTx)
			if err != nil {
				_ = ctxTx.Rollback()
				return err
			}
			for _, id := range chunk {
				if err := syncer.sync(ctx, id); err != nil {
					syncer.Close()
					_ = ctxTx.Rollback()
					return err
				}
			}
			syncer.Close()
			lastID := chunk[len(chunk)-1]
			if _, err := ctxTx.ExecContext(ctx, `INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, tagVisCursorKey, strconv.FormatInt(lastID, 10)); err != nil {
				_ = ctxTx.Rollback()
				return err
			}
			if err := ctxTx.Commit(); err != nil {
				return err
			}
			progress.report(end)
		}
		finTx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		if _, err := finTx.ExecContext(ctx, `DELETE FROM app_settings WHERE key = ?`, tagVisCursorKey); err != nil {
			_ = finTx.Rollback()
			return err
		}
		if _, err := finTx.ExecContext(ctx, `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('tags_hidden_v1', '1')`); err != nil {
			_ = finTx.Rollback()
			return err
		}
		if err := finTx.Commit(); err != nil {
			return err
		}
	}

	log.Info("database migration complete",
		"migration", "tags_hidden_v1",
		"hiddenTags", hiddenTags,
		"affectedArchives", len(archiveIDs),
		"duration", time.Since(startedAt).Round(time.Millisecond),
	)
	return nil
}

type migrationProgress struct {
	logger    *slog.Logger
	migration string
	total     int
	startedAt time.Time
	lastLogAt time.Time
	interval  time.Duration
}

func (p *migrationProgress) report(processed int) {
	now := time.Now()
	if now.Sub(p.lastLogAt) < p.interval {
		return
	}
	p.lastLogAt = now
	p.logger.Info("database migration progress",
		"migration", p.migration,
		"processed", processed,
		"total", p.total,
		"elapsed", now.Sub(p.startedAt).Round(time.Second),
	)
}

func migrateLegacyBookmarksAndDropOldTables(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var hasCatArchives int
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'category_archives')`).Scan(&hasCatArchives); err != nil {
		return err
	}
	if hasCatArchives != 0 {
		var bookmarkCatID string
		err := tx.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = 'bookmark_link'`).Scan(&bookmarkCatID)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if bookmarkCatID != "" {
			now := time.Now().Unix()
			if _, err := tx.ExecContext(ctx, `
				UPDATE archives
				SET favorited_at = COALESCE(
					(SELECT CASE WHEN ca.added_at > 0 THEN ca.added_at ELSE ? END
					 FROM category_archives ca
					 WHERE ca.archive_id = archives.id AND ca.category_id = ?),
					favorited_at
				)
				WHERE favorited_at = 0
				  AND EXISTS (
					SELECT 1 FROM category_archives ca
					WHERE ca.archive_id = archives.id AND ca.category_id = ?
				  )
			`, now, bookmarkCatID, bookmarkCatID); err != nil {
				return err
			}
		}
	}

	const dropSQL = `
		DROP TABLE IF EXISTS category_archives;
		DROP TABLE IF EXISTS categories;
		DROP TABLE IF EXISTS tankoubon_archives;
		DROP TABLE IF EXISTS tankoubons;
		DELETE FROM app_settings WHERE key = 'bookmark_link';
	`
	if _, err := tx.ExecContext(ctx, dropSQL); err != nil {
		return err
	}
	return tx.Commit()
}

func ensureColumn(ctx context.Context, db *sql.DB, table, column, definition string) error {
	rows, err := db.QueryContext(ctx, fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return err
	}
	found := false
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			rows.Close()
			return err
		}
		if strings.EqualFold(name, column) {
			found = true
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	// Explicitly close before ALTER TABLE so MaxOpenConns(1) never holds an active cursor.
	rows.Close()
	if found {
		return nil
	}
	_, err = db.ExecContext(ctx, fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, column, definition))
	return err
}
