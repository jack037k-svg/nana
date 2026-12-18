package store

import (
	"bytes"
	"context"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestTagVisibilityMigrationLimitedRebuild seeds a pre-is_hidden database and
// verifies that Open backfills visibility, rebuilds FTS rows only for archives
// linked to newly hidden tags, and logs migration progress phases.
func TestTagVisibilityMigrationLimitedRebuild(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "legacy.db")

	rawDB, err := openPool(buildDSN(dbPath, false, false), 16*1024*1024, 1, 1, false)
	if err != nil {
		t.Fatalf("openPool legacy: %v", err)
	}
	legacySQL := `
		CREATE TABLE archives (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			public_id TEXT NOT NULL UNIQUE,
			relpath TEXT NOT NULL UNIQUE,
			fingerprint BLOB NOT NULL,
			file_size INTEGER NOT NULL DEFAULT 0,
			file_mtime_ns INTEGER NOT NULL DEFAULT 0,
			title TEXT NOT NULL,
			title_sort_key TEXT NOT NULL,
			title_source TEXT NOT NULL DEFAULT 'auto',
			summary TEXT NOT NULL DEFAULT '',
			extension TEXT NOT NULL DEFAULT 'cbz',
			page_count INTEGER NOT NULL DEFAULT 0,
			progress INTEGER NOT NULL DEFAULT 0,
			is_new INTEGER NOT NULL DEFAULT 1,
			last_read_at INTEGER NOT NULL DEFAULT 0,
			added_at INTEGER NOT NULL DEFAULT 0,
			thumb_page INTEGER NOT NULL DEFAULT 1,
			thumb_hash TEXT NOT NULL DEFAULT '',
			missing_since INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE tags (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			namespace TEXT NOT NULL,
			name TEXT NOT NULL,
			name_lower TEXT NOT NULL,
			UNIQUE(namespace, name_lower)
		);
		CREATE TABLE archive_tags (
			archive_id INTEGER NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
			tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
			source TEXT NOT NULL DEFAULT 'manual',
			PRIMARY KEY (archive_id, tag_id)
		);
		CREATE VIRTUAL TABLE archives_fts USING fts5(title, summary, tags_text, tokenize='trigram');
		CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

		INSERT INTO archives (id, public_id, relpath, fingerprint, title, title_sort_key) VALUES
			(1, 'pub-a00000000001', 'a.cbz', X'01', 'Book A', 'book a'),
			(2, 'pub-b00000000002', 'b.cbz', X'02', 'Book B', 'book b'),
			(3, 'pub-c00000000003', 'c.cbz', X'03', 'Book C', 'book c');
		INSERT INTO tags (id, namespace, name, name_lower) VALUES
			(1, 'artist', 'Alice', 'alice'),
			(2, 'circle', 'Studio', 'studio'),
			(3, 'artist', 'Carol', 'carol'),
			(4, 'date_added', '2024', '2024');
		INSERT INTO archive_tags (archive_id, tag_id, source) VALUES
			(1, 1, 'auto'),
			(1, 2, 'tagger'),
			(2, 3, 'auto'),
			(2, 4, 'auto'),
			(3, 2, 'suppressed');
		-- Archive 2's FTS row is a deliberate stale sentinel: the migration must
		-- leave it untouched because none of its tags become hidden.
		INSERT INTO archives_fts (rowid, title, summary, tags_text) VALUES
			(1, 'Book A', '', 'artist:Alice Alice circle:Studio Studio'),
			(2, 'Book B', '', 'sentinel-untouched'),
			(3, 'Book C', '', '');
	`
	if _, err := rawDB.ExecContext(ctx, legacySQL); err != nil {
		_ = rawDB.Close()
		t.Fatalf("seed legacy DB: %v", err)
	}
	_ = rawDB.Close()

	var buf bytes.Buffer
	log := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})).With("component", "store")
	st, err := Open(Options{DBPath: dbPath, MaxMemoryMB: 16, ReaderConns: 1, Logger: log})
	if err != nil {
		t.Fatalf("store.Open migrated DB: %v", err)
	}

	out := buf.String()
	for _, want := range []string{
		"component=store",
		"database migration starting",
		"tag visibility backfill complete",
		"hiddenTags=1",
		"affectedArchives=1",
		"database migration complete",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("migration log missing %q, got:\n%s", want, out)
		}
	}

	hidden := map[string]int{}
	rows, err := st.reader.QueryContext(ctx, `SELECT name, is_hidden FROM tags`)
	if err != nil {
		t.Fatalf("query tags: %v", err)
	}
	for rows.Next() {
		var name string
		var isHidden int
		if err := rows.Scan(&name, &isHidden); err != nil {
			rows.Close()
			t.Fatalf("scan tag: %v", err)
		}
		hidden[name] = isHidden
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		t.Fatalf("rows: %v", err)
	}
	// Only the tagger-only tag becomes hidden; auto tags and date_added stay visible.
	if hidden["Studio"] != 1 || hidden["Alice"] != 0 || hidden["Carol"] != 0 || hidden["2024"] != 0 {
		t.Fatalf("unexpected is_hidden backfill: %v", hidden)
	}

	ftsText := func(rowid int64) string {
		var tagsText string
		if err := st.reader.QueryRowContext(ctx, `SELECT tags_text FROM archives_fts WHERE rowid = ?`, rowid).Scan(&tagsText); err != nil {
			t.Fatalf("fts row %d: %v", rowid, err)
		}
		return tagsText
	}
	if got := ftsText(1); got != "artist:Alice Alice" {
		t.Fatalf("affected archive FTS = %q, want hidden tag removed", got)
	}
	if got := ftsText(2); got != "sentinel-untouched" {
		t.Fatalf("unaffected archive FTS = %q, want untouched sentinel", got)
	}
	var marked int
	if err := st.reader.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM app_settings WHERE key = 'tags_hidden_v1')`).Scan(&marked); err != nil || marked != 1 {
		t.Fatalf("migration marker missing: marked=%d err=%v", marked, err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("close store: %v", err)
	}

	// Second open: migration already applied, so no starting log at INFO, one DEBUG skip line.
	buf.Reset()
	st2, err := Open(Options{DBPath: dbPath, MaxMemoryMB: 16, ReaderConns: 1, Logger: log})
	if err != nil {
		t.Fatalf("store.Open second time: %v", err)
	}
	defer func() { _ = st2.Close() }()
	out = buf.String()
	if strings.Contains(out, "database migration starting") {
		t.Fatalf("second open should not rerun migration, got:\n%s", out)
	}
	if !strings.Contains(out, "database migration skipped") {
		t.Fatalf("second open should log skipped at debug, got:\n%s", out)
	}
}

func TestMigrationProgressReportsWhenIntervalElapsed(t *testing.T) {
	var buf bytes.Buffer
	p := &migrationProgress{
		logger:    slog.New(slog.NewTextHandler(&buf, nil)),
		migration: "tags_hidden_v1",
		total:     3,
		startedAt: time.Now(),
		lastLogAt: time.Now().Add(-time.Minute),
		interval:  0,
	}
	p.report(1)
	p.report(2)
	out := buf.String()
	if n := strings.Count(out, "database migration progress"); n != 2 {
		t.Fatalf("expected 2 progress lines, got %d:\n%s", n, out)
	}
	for _, want := range []string{"processed=1", "processed=2", "total=3"} {
		if !strings.Contains(out, want) {
			t.Fatalf("progress log missing %q, got:\n%s", want, out)
		}
	}
}
