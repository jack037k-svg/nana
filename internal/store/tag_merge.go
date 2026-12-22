package store

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"

	"nana/internal/model"
)

// TagMergeResult reports how a persistent tag merge changed the library.
type TagMergeResult struct {
	UpdatedArchives int
	MergedTags      int
}

// MergeTags permanently merges source tags into a target tag using set-based SQL
// and prepared FTS rebuilds. If a source resolves via an existing alias to a
// canonical tag effID, effID itself is also aliased to targetID so the persistent
// merge invariant holds and effID cannot resurrect.
func (s *Store) MergeTags(ctx context.Context, sources []model.Tag, target model.Tag) (TagMergeResult, error) {
	var result TagMergeResult
	if len(sources) == 0 {
		return result, fmt.Errorf("%w: at least one source tag is required", ErrInvalidInput)
	}
	if _, err := validateBatchTag(target); err != nil {
		return result, err
	}
	seenSourceKeys := make(map[string]struct{}, len(sources))
	uniqSources := make([]model.Tag, 0, len(sources))
	for _, src := range sources {
		key, err := validateBatchTag(src)
		if err != nil {
			return result, err
		}
		if _, dup := seenSourceKeys[key]; dup {
			continue
		}
		seenSourceKeys[key] = struct{}{}
		uniqSources = append(uniqSources, src)
	}

	targetNS := strings.ToLower(strings.TrimSpace(target.Namespace))
	targetLower := strings.ToLower(strings.TrimSpace(target.Text))
	targetKey := targetNS + "\x00" + targetLower

	var deferredFTSIDs []int64

	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		tagCache := make(map[string]int64, 4)
		targetID, err := ensureTagIDTx(ctx, tx, model.Tag{Namespace: targetNS, Text: strings.TrimSpace(target.Text)}, tagCache, false)
		if err != nil {
			return err
		}

		updatedArchives := make(map[int64]bool)
		processedSourceIDs := make(map[int64]bool)
		merged := 0

		for _, src := range uniqSources {
			srcNS := strings.ToLower(strings.TrimSpace(src.Namespace))
			srcLower := strings.ToLower(strings.TrimSpace(src.Text))
			if srcNS+"\x00"+srcLower == targetKey {
				continue
			}

			var effID int64
			resolvedViaAlias := false
			if canonicalID, found, aerr := resolveAliasIDTx(ctx, tx, srcNS, srcLower); aerr != nil {
				return aerr
			} else if found {
				effID = canonicalID
				resolvedViaAlias = true
			} else {
				id, found, ferr := findRawTagIDTx(ctx, tx, srcNS, srcLower)
				if ferr != nil {
					return ferr
				}
				if found {
					effID = id
				}
			}
			if effID != 0 && effID == targetID {
				continue
			}

			if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO tag_aliases (alias_namespace, alias_name_lower, canonical_tag_id) VALUES (?, ?, ?)`, srcNS, srcLower, targetID); err != nil {
				return err
			}
			merged++

			if effID == 0 || processedSourceIDs[effID] {
				continue
			}
			processedSourceIDs[effID] = true

			// Maintain persistent-merge invariant when merging via an existing alias:
			// the intermediate canonical tag itself must also alias to targetID.
			if resolvedViaAlias {
				var effNS, effLower string
				if err := tx.QueryRowContext(ctx, `SELECT namespace, name_lower FROM tags WHERE id = ?`, effID).Scan(&effNS, &effLower); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO tag_aliases (alias_namespace, alias_name_lower, canonical_tag_id) VALUES (?, ?, ?)`, effNS, effLower, targetID); err != nil {
					return err
				}
			}

			if _, err := tx.ExecContext(ctx, `UPDATE tag_aliases SET canonical_tag_id = ? WHERE canonical_tag_id = ?`, targetID, effID); err != nil {
				return err
			}

			// Collect affected archive IDs before set-based rewrite.
			rows, err := tx.QueryContext(ctx, `SELECT archive_id FROM archive_tags WHERE tag_id = ?`, effID)
			if err != nil {
				return err
			}
			for rows.Next() {
				var aid int64
				if err := rows.Scan(&aid); err != nil {
					rows.Close()
					return err
				}
				updatedArchives[aid] = true
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()

			// Set-based collision resolution matching tagSourceRank: manual > suppressed > tagger > auto.
			if _, err := tx.ExecContext(ctx, `
				UPDATE archive_tags
				SET source = CASE
					WHEN source = 'manual' OR (SELECT s.source FROM archive_tags s WHERE s.archive_id = archive_tags.archive_id AND s.tag_id = ?) = 'manual' THEN 'manual'
					WHEN source = 'suppressed' OR (SELECT s.source FROM archive_tags s WHERE s.archive_id = archive_tags.archive_id AND s.tag_id = ?) = 'suppressed' THEN 'suppressed'
					WHEN source = 'tagger' OR (SELECT s.source FROM archive_tags s WHERE s.archive_id = archive_tags.archive_id AND s.tag_id = ?) = 'tagger' THEN 'tagger'
					ELSE 'auto'
				END
				WHERE tag_id = ?
				  AND EXISTS (SELECT 1 FROM archive_tags s WHERE s.archive_id = archive_tags.archive_id AND s.tag_id = ?)
			`, effID, effID, effID, targetID, effID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
				DELETE FROM archive_tags
				WHERE tag_id = ?
				  AND EXISTS (SELECT 1 FROM archive_tags tgt WHERE tgt.archive_id = archive_tags.archive_id AND tgt.tag_id = ?)
			`, effID, targetID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET tag_id = ? WHERE tag_id = ?`, targetID, effID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE tags SET is_hidden = 1 WHERE id = ?`, effID); err != nil {
				return err
			}
		}

		if merged == 0 {
			return fmt.Errorf("%w: all source tags already resolve to the target tag", ErrInvalidInput)
		}
		result.MergedTags = merged
		result.UpdatedArchives = len(updatedArchives)

		ftsSet := make(map[int64]bool, len(updatedArchives))
		for aid := range updatedArchives {
			ftsSet[aid] = true
		}
		trows, err := tx.QueryContext(ctx, `SELECT archive_id FROM archive_tags WHERE tag_id = ? AND source != 'suppressed'`, targetID)
		if err != nil {
			return err
		}
		for trows.Next() {
			var aid int64
			if err := trows.Scan(&aid); err != nil {
				trows.Close()
				return err
			}
			ftsSet[aid] = true
		}
		if err := trows.Err(); err != nil {
			trows.Close()
			return err
		}
		trows.Close()

		ftsIDs := make([]int64, 0, len(ftsSet))
		for aid := range ftsSet {
			ftsIDs = append(ftsIDs, aid)
		}
		sort.Slice(ftsIDs, func(i, j int) bool { return ftsIDs[i] < ftsIDs[j] })

		if len(ftsIDs) <= inlineFTSRebuildLimit {
			return syncArchivesFTSBatchTx(ctx, tx, ftsIDs)
		}
		deferredFTSIDs = ftsIDs
		return nil
	})
	if err != nil {
		return TagMergeResult{}, err
	}
	if len(deferredFTSIDs) > 0 {
		if err := syncArchivesFTSChunked(ctx, s, deferredFTSIDs); err != nil {
			return result, err
		}
	}
	return result, nil
}
