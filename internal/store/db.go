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

const maxTagStatsCatCache = 64

type tagStatsSFKey struct {
	gen      int64
	category string // "" for global; lowercased trimmed category otherwise
}

type tagStatsCacheEntry struct {
	stats          []model.TagStat
	categoryHidden bool
	found          bool
}

// Store manages nana's SQLite database with isolated writer and reader pools.
type Store struct {
	writer          *sql.DB
	reader          *sql.DB
	readerConns     int
	dbPath          string
	archivesPerPage int
	writeMu         sync.Mutex
	backupMu        sync.Mutex

	tagStatsGen       atomic.Int64
	tagStatsSF        singleflight.Group[tagStatsSFKey, tagStatsCacheEntry]
	tagStatsMu        sync.RWMutex
	tagStatsCachedGen int64
	tagStatsCached    []model.TagStat
	tagStatsCatCache  map[string]tagStatsCacheEntry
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
	} else if opts.MaxMemoryMB < 16 {
		opts.MaxMemoryMB = 16
	}

	isMemory := opts.DBPath == ":memory:" || strings.HasPrefix(opts.DBPath, "file::memory:")
	if !isMemory {
		if err := os.MkdirAll(filepath.Dir(opts.DBPath), 0o755); err != nil {
			return nil, fmt.Errorf("store: mkdir db dir: %w", err)
		}
	}

	maxMemBytes := opts.MaxMemoryMB * 1024 * 1024
	writerDSN := buildDSN(opts.DBPath, false, isMemory, opts.MaxMemoryMB)
	readerDSN := buildDSN(opts.DBPath, !isMemory, isMemory, opts.MaxMemoryMB)

	writer, err := openPool(writerDSN, maxMemBytes, 1, 1, false, isMemory)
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
		reader, err = openPool(readerDSN, maxMemBytes, opts.ReaderConns, opts.ReaderConns, true, false)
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

func buildDSN(dbPath string, readOnly, isMemory bool, maxMemMB ...int64) string {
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
	cacheKB := 8000
	if len(maxMemMB) > 0 && maxMemMB[0] > 0 {
		cacheKB = min(8000, max(1000, int(maxMemMB[0])*256))
	}
	q := url.Values{}
	q.Set("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "foreign_keys(ON)")
	q.Add("_pragma", "temp_store(MEMORY)")
	q.Add("_pragma", fmt.Sprintf("cache_size(-%d)", cacheKB))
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

func buildBackupDSN(dbPath string) string {
	absPath, err := filepath.Abs(dbPath)
	if err == nil {
		dbPath = absPath
	}
	slashed := filepath.ToSlash(dbPath)
	escaped := strings.NewReplacer("%", "%25", "?", "%3F", "#", "%23").Replace(slashed)
	q := url.Values{}
	q.Set("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "temp_store(FILE)")
	q.Add("_pragma", "cache_size(-4000)")
	return "file:" + escaped + "?" + q.Encode()
}

func openPool(dsn string, maxMemBytes int64, maxOpen, maxIdle int, readOnly bool, isMemory ...bool) (*sql.DB, error) {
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
	mem := len(isMemory) > 0 && isMemory[0]
	if !mem {
		db.SetConnMaxIdleTime(10 * time.Minute)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}
	if !readOnly {
		_, _ = db.ExecContext(ctx, `PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY;`)
	}
	return db, nil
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
	s.tagStatsMu.Lock()
	s.tagStatsCached = nil
	s.tagStatsCachedGen = 0
	s.tagStatsCatCache = nil
	s.tagStatsMu.Unlock()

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
	if s.reader != nil && s.reader != s.writer {
		s.reader.SetMaxIdleConns(0)
		s.reader.SetMaxIdleConns(s.readerConns)
	}
}

// BackupTo creates a consistent standalone SQLite backup using VACUUM INTO.
// File-backed DBs run on a dedicated connection with temp_store=FILE and without
// holding writeMu, so live reads and writes continue uninterrupted during backups.
func (s *Store) BackupTo(ctx context.Context, dstPath string) error {
	if err := os.MkdirAll(filepath.Dir(dstPath), 0o755); err != nil {
		return err
	}
	_ = os.Remove(dstPath)

	s.backupMu.Lock()
	defer s.backupMu.Unlock()

	if s.dbPath == "" || s.dbPath == ":memory:" || strings.HasPrefix(s.dbPath, "file::memory:") {
		s.writeMu.Lock()
		defer s.writeMu.Unlock()
		_, err := s.writer.ExecContext(ctx, `VACUUM INTO ?`, dstPath)
		return err
	}

	var d driver.SQLite
	conn, err := d.OpenConnector(buildBackupDSN(s.dbPath))
	if err != nil {
		return err
	}
	bDB := sql.OpenDB(conn)
	bDB.SetMaxOpenConns(1)
	bDB.SetMaxIdleConns(1)
	defer func() { _ = bDB.Close() }()

	_, err = bDB.ExecContext(ctx, `VACUUM INTO ?`, dstPath)
	return err
}

// DBPath returns the configured database path.
func (s *Store) DBPath() string {
	return s.dbPath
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
