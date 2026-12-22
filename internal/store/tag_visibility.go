package store

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"

	"nana/internal/model"
)

const inlineFTSRebuildLimit = 200

// TagVisibilityCriteria selects tags by namespace and archive-count weight for
// bulk visibility changes. Unset fields match everything (date_added excluded).
type TagVisibilityCriteria struct {
	Namespace    string
	HasNamespace bool
	WeightLt     int
	HasWeightLt  bool
	WeightGte    int
	HasWeightGte bool
}

// SetTagsVisibility sets the global hidden flag on tags. Exactly one selector
// must be provided: an explicit tag list or criteria.
// Returns the number of tags whose flag actually changed. Large affected sets
// rebuild FTS in bounded chunks so writeMu is not held across thousands of updates.
func (s *Store) SetTagsVisibility(ctx context.Context, hidden bool, tags []model.Tag, criteria *TagVisibilityCriteria) (int, error) {
	if len(tags) == 0 && criteria == nil {
		return 0, fmt.Errorf("%w: at least one tag or criteria is required", ErrInvalidInput)
	}
	hiddenInt := 0
	if hidden {
		hiddenInt = 1
	}

	changedCount := 0
	var deferredFTSIDs []int64

	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		var changedIDs []int64
		if criteria != nil {
			query := `
				SELECT t.id
				FROM tags t
				JOIN archive_tags at ON at.tag_id = t.id AND at.source != 'suppressed'
				WHERE at.archive_id NOT IN (SELECT id FROM archives WHERE missing_since > 0)
				  AND t.is_hidden != ?
				  AND t.namespace <> 'date_added'`
			args := []any{hiddenInt}
			if criteria.HasNamespace {
				query += ` AND t.namespace = ?`
				args = append(args, strings.ToLower(strings.TrimSpace(criteria.Namespace)))
			}
			having := []string{}
			if criteria.HasWeightLt {
				having = append(having, `COUNT(at.archive_id) < ?`)
				args = append(args, criteria.WeightLt)
			}
			if criteria.HasWeightGte {
				having = append(having, `COUNT(at.archive_id) >= ?`)
				args = append(args, criteria.WeightGte)
			}
			query += ` GROUP BY t.id`
			if len(having) > 0 {
				query += ` HAVING ` + strings.Join(having, ` AND `)
			}
			rows, err := tx.QueryContext(ctx, query, args...)
			if err != nil {
				return err
			}
			for rows.Next() {
				var id int64
				if err := rows.Scan(&id); err != nil {
					rows.Close()
					return err
				}
				changedIDs = append(changedIDs, id)
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()
		} else {
			tagCache := make(map[string]int64, len(tags))
			seen := make(map[int64]bool)
			for _, t := range dedupeTags(tags) {
				if strings.EqualFold(strings.TrimSpace(t.Namespace), "date_added") {
					continue
				}
				id, found, err := findTagIDTx(ctx, tx, t, tagCache)
				if err != nil {
					return err
				}
				if !found || seen[id] {
					continue
				}
				seen[id] = true
				var cur int
				if err := tx.QueryRowContext(ctx, `SELECT is_hidden FROM tags WHERE id = ?`, id).Scan(&cur); err != nil {
					return err
				}
				if cur != hiddenInt {
					changedIDs = append(changedIDs, id)
				}
			}
		}

		if len(changedIDs) == 0 {
			return nil
		}
		changedCount = len(changedIDs)

		for start := 0; start < len(changedIDs); start += sqlInChunkSize {
			chunk := changedIDs[start:min(start+sqlInChunkSize, len(changedIDs))]
			ph, phArgs := int64InClause(chunk)
			execArgs := append([]any{hiddenInt}, phArgs...)
			if _, err := tx.ExecContext(ctx, `UPDATE tags SET is_hidden = ? WHERE id IN (`+ph+`)`, execArgs...); err != nil {
				return err
			}
		}

		affected := make(map[int64]bool)
		for start := 0; start < len(changedIDs); start += sqlInChunkSize {
			chunk := changedIDs[start:min(start+sqlInChunkSize, len(changedIDs))]
			ph, phArgs := int64InClause(chunk)
			rows, err := tx.QueryContext(ctx, `SELECT DISTINCT at.archive_id FROM archive_tags at WHERE at.tag_id IN (`+ph+`) AND at.source != 'suppressed'`, phArgs...)
			if err != nil {
				return err
			}
			for rows.Next() {
				var aid int64
				if err := rows.Scan(&aid); err != nil {
					rows.Close()
					return err
				}
				affected[aid] = true
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()
		}

		affectedIDs := make([]int64, 0, len(affected))
		for aid := range affected {
			affectedIDs = append(affectedIDs, aid)
		}
		sort.Slice(affectedIDs, func(i, j int) bool { return affectedIDs[i] < affectedIDs[j] })

		if len(affectedIDs) <= inlineFTSRebuildLimit {
			return syncArchivesFTSBatchTx(ctx, tx, affectedIDs)
		}
		deferredFTSIDs = affectedIDs
		return nil
	})
	if err != nil {
		return 0, err
	}
	if len(deferredFTSIDs) > 0 {
		if err := syncArchivesFTSChunked(ctx, s, deferredFTSIDs); err != nil {
			return changedCount, err
		}
	}
	return changedCount, nil
}
