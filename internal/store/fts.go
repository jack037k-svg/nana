package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// ftsSyncer keeps archives_fts and archives.artist_sort_key synchronized using
// prepared statements reused across a batch transaction.
type ftsSyncer struct {
	selArchive *sql.Stmt
	selTags    *sql.Stmt
	delFTS     *sql.Stmt
	insFTS     *sql.Stmt
	updArtist  *sql.Stmt
}

func newFTSSyncer(ctx context.Context, tx *sql.Tx) (*ftsSyncer, error) {
	s := &ftsSyncer{}
	var err error
	s.selArchive, err = tx.PrepareContext(ctx, `SELECT title, summary FROM archives WHERE id = ?`)
	if err != nil {
		s.Close()
		return nil, err
	}
	// Order follows archive_tags PK (archive_id, tag_id); skip redundant sort when joining aliases.
	s.selTags, err = tx.PrepareContext(ctx, `
		SELECT t.id, t.namespace, t.name, t.name_lower, al.alias_namespace, al.alias_name_lower
		FROM archive_tags at
		JOIN tags t ON t.id = at.tag_id
		LEFT JOIN tag_aliases al ON al.canonical_tag_id = t.id
		WHERE at.archive_id = ? AND at.source != 'suppressed' AND t.is_hidden = 0
	`)
	if err != nil {
		s.Close()
		return nil, err
	}
	s.delFTS, err = tx.PrepareContext(ctx, `DELETE FROM archives_fts WHERE rowid = ?`)
	if err != nil {
		s.Close()
		return nil, err
	}
	s.insFTS, err = tx.PrepareContext(ctx, `INSERT INTO archives_fts(rowid, title, summary, tags_text) VALUES (?, ?, ?, ?)`)
	if err != nil {
		s.Close()
		return nil, err
	}
	s.updArtist, err = tx.PrepareContext(ctx, `UPDATE archives SET artist_sort_key = ? WHERE id = ? AND artist_sort_key != ?`)
	if err != nil {
		s.Close()
		return nil, err
	}
	return s, nil
}

func (s *ftsSyncer) Close() {
	if s.selArchive != nil {
		_ = s.selArchive.Close()
	}
	if s.selTags != nil {
		_ = s.selTags.Close()
	}
	if s.delFTS != nil {
		_ = s.delFTS.Close()
	}
	if s.insFTS != nil {
		_ = s.insFTS.Close()
	}
	if s.updArtist != nil {
		_ = s.updArtist.Close()
	}
}

func (s *ftsSyncer) sync(ctx context.Context, archiveID int64) error {
	var title, summary string
	if err := s.selArchive.QueryRowContext(ctx, archiveID).Scan(&title, &summary); err != nil {
		return err
	}
	rows, err := s.selTags.QueryContext(ctx, archiveID)
	if err != nil {
		return err
	}
	var tagParts []string
	seenTags := make(map[int64]struct{}, 16)
	minArtist := ""
	for rows.Next() {
		var tid int64
		var ns, name, nameLower string
		var aliasNS, aliasLower sql.NullString
		if err := rows.Scan(&tid, &ns, &name, &nameLower, &aliasNS, &aliasLower); err != nil {
			rows.Close()
			return err
		}
		if _, dup := seenTags[tid]; !dup {
			seenTags[tid] = struct{}{}
			if ns != "" {
				tagParts = append(tagParts, modelFormatTag(ns, name), name)
				if ns == "artist" && (minArtist == "" || nameLower < minArtist) {
					minArtist = nameLower
				}
			} else {
				tagParts = append(tagParts, name)
			}
		}
		// Alias names are indexed once per alias row alongside the deduplicated canonical tag.
		if aliasLower.Valid && aliasLower.String != "" {
			if aliasNS.Valid && aliasNS.String != "" {
				tagParts = append(tagParts, modelFormatTag(aliasNS.String, aliasLower.String))
			}
			tagParts = append(tagParts, aliasLower.String)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	if _, err := s.updArtist.ExecContext(ctx, minArtist, archiveID, minArtist); err != nil {
		return err
	}
	if _, err := s.delFTS.ExecContext(ctx, archiveID); err != nil {
		return err
	}
	_, err = s.insFTS.ExecContext(ctx, archiveID, title, summary, strings.Join(tagParts, " "))
	return err
}

func modelFormatTag(ns, name string) string {
	return ns + ":" + name
}

func syncArchiveFTSTx(ctx context.Context, tx *sql.Tx, archiveID int64) error {
	syncer, err := newFTSSyncer(ctx, tx)
	if err != nil {
		return err
	}
	defer syncer.Close()
	return syncer.sync(ctx, archiveID)
}

func syncArchivesFTSBatchTx(ctx context.Context, tx *sql.Tx, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	syncer, err := newFTSSyncer(ctx, tx)
	if err != nil {
		return err
	}
	defer syncer.Close()
	for _, aid := range ids {
		if err := syncer.sync(ctx, aid); err != nil {
			return err
		}
	}
	return nil
}

// syncArchivesFTSChunked rebuilds FTS rows in bounded write transactions so
// bulk visibility/merge operations release writeMu between chunks and stay well
// inside SQLite WASM memory limits.
func syncArchivesFTSChunked(ctx context.Context, s *Store, ids []int64) error {
	const chunkSize = 500
	for start := 0; start < len(ids); start += chunkSize {
		if err := ctx.Err(); err != nil {
			return err
		}
		chunk := ids[start:min(start+chunkSize, len(ids))]
		if err := s.withWriteTx(ctx, func(tx *sql.Tx) error {
			return syncArchivesFTSBatchTx(ctx, tx, chunk)
		}); err != nil {
			return fmt.Errorf("sync FTS chunk [%d:%d]: %w", start, start+len(chunk), err)
		}
	}
	return nil
}
