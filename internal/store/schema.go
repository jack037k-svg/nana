package store

const schemaSQL = `
CREATE TABLE IF NOT EXISTS archives (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	public_id TEXT NOT NULL UNIQUE,
	relpath TEXT NOT NULL UNIQUE,
	fingerprint BLOB NOT NULL,
	file_size INTEGER NOT NULL DEFAULT 0,
	file_mtime_ns INTEGER NOT NULL DEFAULT 0,
	title TEXT NOT NULL,
	title_sort_key TEXT NOT NULL,
	title_source TEXT NOT NULL DEFAULT 'auto',
	artist_sort_key TEXT NOT NULL DEFAULT '',
	summary TEXT NOT NULL DEFAULT '',
	extension TEXT NOT NULL DEFAULT 'cbz',
	page_count INTEGER NOT NULL DEFAULT 0,
	progress INTEGER NOT NULL DEFAULT 0,
	is_new INTEGER NOT NULL DEFAULT 1,
	last_read_at INTEGER NOT NULL DEFAULT 0,
	added_at INTEGER NOT NULL DEFAULT 0,
	thumb_page INTEGER NOT NULL DEFAULT 1,
	thumb_hash TEXT NOT NULL DEFAULT '',
	missing_since INTEGER NOT NULL DEFAULT 0,
	favorited_at INTEGER NOT NULL DEFAULT 0
);

DROP INDEX IF EXISTS idx_archives_sort_title;
DROP INDEX IF EXISTS idx_archives_added_at;
DROP INDEX IF EXISTS idx_archives_last_read;
DROP INDEX IF EXISTS idx_archives_missing;

CREATE INDEX IF NOT EXISTS idx_archives_fingerprint ON archives(fingerprint);
CREATE INDEX IF NOT EXISTS idx_archives_active_title ON archives(title_sort_key ASC, id ASC) WHERE missing_since = 0;
CREATE INDEX IF NOT EXISTS idx_archives_active_added ON archives(added_at DESC, title_sort_key ASC, id ASC) WHERE missing_since = 0;
CREATE INDEX IF NOT EXISTS idx_archives_active_last_read ON archives(last_read_at DESC, title_sort_key ASC, id ASC) WHERE missing_since = 0;
CREATE INDEX IF NOT EXISTS idx_archives_active_pages ON archives(page_count DESC, title_sort_key ASC, id ASC) WHERE missing_since = 0;
CREATE INDEX IF NOT EXISTS idx_archives_active_size ON archives(file_size DESC, title_sort_key ASC, id ASC) WHERE missing_since = 0;
CREATE INDEX IF NOT EXISTS idx_archives_missing_only ON archives(missing_since) WHERE missing_since > 0;

CREATE TABLE IF NOT EXISTS tags (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	namespace TEXT NOT NULL,
	name TEXT NOT NULL,
	name_lower TEXT NOT NULL,
	is_hidden INTEGER NOT NULL DEFAULT 0,
	UNIQUE(namespace, name_lower)
);

DROP INDEX IF EXISTS idx_tags_ns_lower;
CREATE INDEX IF NOT EXISTS idx_tags_lower ON tags(name_lower);

-- source: 'auto' (path rules), 'manual' (user or imported), 'tagger' (external tagger reconcile),
-- 'suppressed' (system tag explicitly removed by user; blocks resurrection by every producer)
CREATE TABLE IF NOT EXISTS archive_tags (
	archive_id INTEGER NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
	tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
	source TEXT NOT NULL DEFAULT 'manual',
	PRIMARY KEY (archive_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_archive_tags_active_tag ON archive_tags(tag_id, archive_id) WHERE source != 'suppressed';
CREATE INDEX IF NOT EXISTS idx_archive_tags_active_arc ON archive_tags(archive_id, tag_id) WHERE source != 'suppressed';

-- Persistent tag merges: alias (namespace, name_lower) always resolves to the
-- canonical tag. Invariant: a canonical tag is never itself an alias (merges
-- repoint existing aliases), so resolution is a single hop.
CREATE TABLE IF NOT EXISTS tag_aliases (
    alias_namespace TEXT NOT NULL,
    alias_name_lower TEXT NOT NULL,
    canonical_tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (alias_namespace, alias_name_lower)
);

CREATE INDEX IF NOT EXISTS idx_tag_aliases_canonical ON tag_aliases(canonical_tag_id);
CREATE INDEX IF NOT EXISTS idx_tag_aliases_lower ON tag_aliases(alias_name_lower);

CREATE VIRTUAL TABLE IF NOT EXISTS archives_fts USING fts5(
	title,
	summary,
	tags_text,
	tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS archive_toc (
	archive_id INTEGER NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
	page INTEGER NOT NULL,
	name TEXT NOT NULL,
	PRIMARY KEY (archive_id, page)
);

CREATE TABLE IF NOT EXISTS app_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	task TEXT NOT NULL,
	state TEXT NOT NULL,
	notes_json TEXT NOT NULL DEFAULT '{}',
	error TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
`
