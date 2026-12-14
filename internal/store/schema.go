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
	UNIQUE(namespace, name_lower)
);

CREATE INDEX IF NOT EXISTS idx_tags_ns_lower ON tags(namespace, name_lower);
CREATE INDEX IF NOT EXISTS idx_tags_lower ON tags(name_lower);

-- source: 'auto' (path rules), 'manual' (user or imported), 'suppressed' (auto tag explicitly removed by user)
CREATE TABLE IF NOT EXISTS archive_tags (
	archive_id INTEGER NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
	tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
	source TEXT NOT NULL DEFAULT 'manual',
	PRIMARY KEY (archive_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_archive_tags_active_tag ON archive_tags(tag_id, archive_id) WHERE source != 'suppressed';
CREATE INDEX IF NOT EXISTS idx_archive_tags_active_arc ON archive_tags(archive_id, tag_id) WHERE source != 'suppressed';

CREATE VIRTUAL TABLE IF NOT EXISTS archives_fts USING fts5(
	title,
	summary,
	tags_text,
	tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS categories (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	pinned INTEGER NOT NULL DEFAULT 0,
	search TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS category_archives (
	category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
	archive_id INTEGER NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
	added_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (category_id, archive_id)
);

CREATE INDEX IF NOT EXISTS idx_category_archives_arc ON category_archives(archive_id, category_id);

CREATE TABLE IF NOT EXISTS tankoubons (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	summary TEXT NOT NULL DEFAULT '',
	tags_raw TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tankoubon_archives (
	tankoubon_id TEXT NOT NULL REFERENCES tankoubons(id) ON DELETE CASCADE,
	archive_id INTEGER NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
	position INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (tankoubon_id, archive_id)
);

CREATE INDEX IF NOT EXISTS idx_tankoubon_archives_arc ON tankoubon_archives(archive_id, tankoubon_id);
CREATE INDEX IF NOT EXISTS idx_tankoubon_archives_pos ON tankoubon_archives(tankoubon_id, position, archive_id);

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
