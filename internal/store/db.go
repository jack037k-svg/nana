package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	sqldriver "database/sql/driver"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ncruces/go-sqlite3"
	"github.com/ncruces/go-sqlite3/driver"
	"github.com/ncruces/go-sqlite3/ext/fts5"

	"nana/internal/model"
	"nana/internal/singleflight"
)

func init() {
	sqlite3.AutoExtension(fts5.Register)
}

// ErrNotFound is returned when a requested record does not exist.
var ErrNotFound = errors.New("not found")

// ErrInvalidInput is returned when caller-supplied parameters fail validation.
var ErrInvalidInput = errors.New("invalid input")

// Options configures SQLite store initialization.
type Options struct {
	DBPath          string
	MaxMemoryMB     int64
	ReaderConns     int
	ArchivesPerPage int
	Logger          *slog.Logger // nil discards initialization logs (tests)
}

// Store manages nana's SQLite database with isolated writer and reader pools.
type Store struct {
	writer          *sql.DB
	reader          *sql.DB
	readerConns     int
	dbPath          string
	archivesPerPage int
	writeMu         sync.Mutex

	tagStatsGen       atomic.Int64
	tagStatsSF        singleflight.Group[int64, []model.TagStat]
	tagStatsMu        sync.RWMutex
	tagStatsCachedGen int64
	tagStatsCached    []model.TagStat
}

// maxMemConnector wraps a database/sql driver.Connector to inject sqlite3.WithMaxMemory
// on every opened SQLite connection.
type maxMemConnector struct {
	base     sqldriver.Connector
	maxBytes int64
}

func (c *maxMemConnector) Connect(ctx context.Context) (sqldriver.Conn, error) {
	if c.maxBytes > 0 {
		ctx = sqlite3.WithMaxMemory(ctx, c.maxBytes)
	}
	return c.base.Connect(ctx)
}

func (c *maxMemConnector) Driver() sqldriver.Driver {
	return c.base.Driver()
}

// Open initializes the SQLite database (creating parent dirs and schema as needed).
func Open(opts Options) (*Store, error) {
	if opts.DBPath == "" {
		return nil, errors.New("store: DBPath is required")
	}
	if opts.ReaderConns < 1 {
		opts.ReaderConns = 4
	}
	if opts.ArchivesPerPage < 10 {
		opts.ArchivesPerPage = 100
	}
	if opts.ArchivesPerPage > MaxSearchLimit {
		opts.ArchivesPerPage = MaxSearchLimit
	}
	if opts.MaxMemoryMB <= 0 {
		opts.MaxMemoryMB = 32
	}

	isMemory := opts.DBPath == ":memory:" || strings.HasPrefix(opts.DBPath, "file::memory:")
	if !isMemory {
		if err := os.MkdirAll(filepath.Dir(opts.DBPath), 0o755); err != nil {
			return nil, fmt.Errorf("store: mkdir db dir: %w", err)
		}
	}

	maxMemBytes := opts.MaxMemoryMB * 1024 * 1024
	writerDSN := buildDSN(opts.DBPath, false, isMemory)
	readerDSN := buildDSN(opts.DBPath, !isMemory, isMemory)

	writer, err := openPool(writerDSN, maxMemBytes, 1, 1, false)
	if err != nil {
		return nil, fmt.Errorf("store: open writer: %w", err)
	}

	log := opts.Logger
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	if err := migrate(writer, log); err != nil {
		_ = writer.Close()
		return nil, fmt.Errorf("store: migrate: %w", err)
	}

	var reader *sql.DB
	if isMemory {
		// In-memory DB shares the single writer connection unless shared cache is used.
		reader = writer
	} else {
		reader, err = openPool(readerDSN, maxMemBytes, opts.ReaderConns, opts.ReaderConns, true)
		if err != nil {
			_ = writer.Close()
			return nil, fmt.Errorf("store: open reader: %w", err)
		}
	}

	return &Store{
		writer:          writer,
		reader:          reader,
		readerConns:     opts.ReaderConns,
		dbPath:          opts.DBPath,
		archivesPerPage: opts.ArchivesPerPage,
	}, nil
}

func buildDSN(dbPath string, readOnly, isMemory bool) string {
	if isMemory {
		return dbPath
	}
	absPath, err := filepath.Abs(dbPath)
	if err == nil {
		dbPath = absPath
	}
	slashed := filepath.ToSlash(dbPath)
	// SQLite URI filename encoding: escape ?, #, and % in path while keeping '/' and Windows drive ':'.
	escaped := strings.NewReplacer("%", "%25", "?", "%3F", "#", "%23").Replace(slashed)
	q := url.Values{}
	q.Set("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "foreign_keys(ON)")
	q.Add("_pragma", "temp_store(MEMORY)")
	q.Add("_pragma", "cache_size(-8000)") // ~8MB page cache per conn
	if readOnly {
		q.Set("mode", "ro")
		q.Add("_pragma", "query_only(ON)")
	} else {
		q.Set("_txlock", "immediate")
		q.Add("_pragma", "journal_mode(WAL)")
		q.Add("_pragma", "synchronous(NORMAL)")
	}
	return "file:" + escaped + "?" + q.Encode()
}

func openPool(dsn string, maxMemBytes int64, maxOpen, maxIdle int, readOnly bool) (*sql.DB, error) {
	var d driver.SQLite
	baseConn, err := d.OpenConnector(dsn)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(&maxMemConnector{
		base:     baseConn,
		maxBytes: maxMemBytes,
	})
	db.SetMaxOpenConns(maxOpen)
	db.SetMaxIdleConns(maxIdle)
	db.SetConnMaxIdleTime(10 * time.Minute)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	if !readOnly {
		// Ensure pragmas are applied even on :memory: DBs.
		_, _ = db.ExecContext(ctx, `PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY;`)
	}
	return db, nil
}

func migrate(db *sql.DB, log *slog.Logger) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := db.ExecContext(ctx, schemaSQL); err != nil {
		return err
	}
	if err := ensureColumn(ctx, db, "archives", "title_source", "TEXT NOT NULL DEFAULT 'auto'"); err != nil {
		return err
	}
	if err := ensureColumn(ctx, db, "archives", "favorited_at", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, `
		CREATE INDEX IF NOT EXISTS idx_archives_active_favorited
		ON archives(favorited_at DESC, title_sort_key ASC, id ASC)
		WHERE missing_since = 0 AND favorited_at > 0;
	`); err != nil {
		return err
	}
	if err := migrateLegacyBookmarksAndDropOldTables(ctx, db); err != nil {
		return err
	}
	if err := migrateTagVisibility(db, log); err != nil {
		return err
	}
	// Populate/refresh planner statistics so partial and covering indexes are chosen immediately.
	if _, err := db.ExecContext(ctx, `PRAGMA optimize(0x10002);`); err != nil {
		_, _ = db.ExecContext(ctx, `PRAGMA optimize;`)
	}
	return nil
}

// migrateTagVisibility adds tags.is_hidden, backfills initial visibility from
// tag provenance (auto/manual history stays visible, tagger-only becomes hidden),
// and rebuilds FTS rows so hidden tags leave the default search index. Only
// archives linked to a newly hidden (visible-source) tag can have a stale FTS
// row, so the rebuild is limited to those; all other archives keep valid rows.
// The backfill, FTS rebuild, and completion marker run in one transaction so an
// interrupted migration is retried cleanly on the next startup.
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
	hiddenTags, _ := res.RowsAffected()

	// FTS rows only go stale for archives linked (via a visible source) to a
	// tag that just became hidden; suppressed links never contributed to search.
	idRows, err := tx.QueryContext(ctx, `
		SELECT DISTINCT at.archive_id
		FROM archive_tags at
		JOIN tags t ON t.id = at.tag_id
		WHERE at.source <> 'suppressed' AND t.is_hidden = 1
		ORDER BY at.archive_id ASC`)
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
	for i, id := range archiveIDs {
		if err := syncArchiveFTSTx(ctx, tx, id); err != nil {
			return err
		}
		progress.report(i + 1)
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('tags_hidden_v1', '1')`); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	log.Info("database migration complete",
		"migration", "tags_hidden_v1",
		"hiddenTags", hiddenTags,
		"affectedArchives", len(archiveIDs),
		"duration", time.Since(startedAt).Round(time.Millisecond),
	)
	return nil
}

// migrationProgressInterval throttles progress logs during long migrations so
// `docker logs` shows steady progress without flooding lines.
const migrationProgressInterval = 10 * time.Second

// migrationProgress emits throttled progress lines for a bulk migration loop.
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
	var hasCatArchives int
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'category_archives')`).Scan(&hasCatArchives); err != nil {
		return err
	}
	if hasCatArchives != 0 {
		var bookmarkCatID string
		err := db.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = 'bookmark_link'`).Scan(&bookmarkCatID)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if bookmarkCatID != "" {
			now := time.Now().Unix()
			if _, err := db.ExecContext(ctx, `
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
	_, err := db.ExecContext(ctx, dropSQL)
	return err
}

func ensureColumn(ctx context.Context, db *sql.DB, table, column, definition string) error {
	rows, err := db.QueryContext(ctx, fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int
		var name, ctype string
		var notnull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
			return err
		}
		if strings.EqualFold(name, column) {
			return nil
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, fmt.Sprintf(`ALTER TABLE %s ADD COLUMN %s %s`, table, column, definition))
	return err
}

// Optimize updates SQLite query planner statistics (useful after bulk scans or imports).
func (s *Store) Optimize(ctx context.Context) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if _, err := s.writer.ExecContext(ctx, `ANALYZE;`); err != nil {
		_, _ = s.writer.ExecContext(ctx, `PRAGMA optimize;`)
	}
}

// Close checkpoints WAL and closes both SQLite pools cleanly.
func (s *Store) Close() error {
	var errs []error
	if s.reader != nil && s.reader != s.writer {
		if err := s.reader.Close(); err != nil {
			errs = append(errs, err)
		}
	}
	if s.writer != nil {
		s.writeMu.Lock()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, _ = s.writer.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE);`)
		cancel()
		if err := s.writer.Close(); err != nil {
			errs = append(errs, err)
		}
		s.writeMu.Unlock()
	}
	return errors.Join(errs...)
}

// ReleaseMemory instructs SQLite connections to release unused page cache and WASM memory.
func (s *Store) ReleaseMemory(ctx context.Context) {
	if s.writer != nil {
		s.writeMu.Lock()
		_, _ = s.writer.ExecContext(ctx, `PRAGMA shrink_memory;`)
		if conn, err := s.writer.Conn(ctx); err == nil {
			_ = conn.Raw(func(driverConn any) error {
				if sc, ok := driverConn.(driver.Conn); ok {
					return sc.Raw().ReleaseMemory()
				}
				return nil
			})
			_ = conn.Close()
		}
		s.writeMu.Unlock()
	}
	// Closing idle reader connections immediately releases all idle SQLite WASM heaps back to Go/OS
	// without disrupting any in-flight queries.
	if s.reader != nil && s.reader != s.writer {
		s.reader.SetMaxIdleConns(0)
		s.reader.SetMaxIdleConns(s.readerConns)
	}
}

// BackupTo creates a consistent standalone SQLite backup using VACUUM INTO.
// Safe to call while WAL reads/writes are active.
func (s *Store) BackupTo(ctx context.Context, dstPath string) error {
	if err := os.MkdirAll(filepath.Dir(dstPath), 0o755); err != nil {
		return err
	}
	_ = os.Remove(dstPath)

	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	_, err := s.writer.ExecContext(ctx, `VACUUM INTO ?`, dstPath)
	return err
}

// DBSizeBytes returns the total on-disk bytes used by the SQLite database and its WAL/SHM sidecars.
func (s *Store) DBSizeBytes() int64 {
	if s.dbPath == "" || s.dbPath == ":memory:" || strings.HasPrefix(s.dbPath, "file::memory:") {
		return 0
	}
	var total int64
	for _, p := range []string{s.dbPath, s.dbPath + "-wal", s.dbPath + "-shm"} {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			total += st.Size()
		}
	}
	return total
}

// ArchivesPerPage returns the configured default search page size.
func (s *Store) ArchivesPerPage() int {
	return s.archivesPerPage
}

// newPublicID generates a 16-char lowercase hex random immutable ID (64 bits of entropy).
func newPublicID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("%016x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

type queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (s *Store) withReadTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	// In-memory DBs share a single writer connection; read-only tx options fail on writable memory DBs if busy,
	// so keep BeginTx read-only only when reader is isolated from writer.
	var opts *sql.TxOptions
	if s.reader != s.writer {
		opts = &sql.TxOptions{ReadOnly: true}
	}
	tx, err := s.reader.BeginTx(ctx, opts)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	return fn(tx)
}

func (s *Store) withWriteTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	return s.execWriteTx(ctx, false, fn)
}

func (s *Store) withTagWriteTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	return s.execWriteTx(ctx, true, fn)
}

func (s *Store) execWriteTx(ctx context.Context, invalidatesTagStats bool, fn func(tx *sql.Tx) error) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	tx, err := s.writer.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if invalidatesTagStats {
		s.tagStatsGen.Add(1)
	}
	return nil
}
