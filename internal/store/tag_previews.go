package store

import (
	"context"
	"database/sql"
	"strings"

	"nana/internal/model"
)

// TagPreview holds the newest active archives carrying a tag and their total count.
type TagPreview struct {
	Archives []model.Archive
	Total    int
}

func parsePreviewTag(raw string) (model.Tag, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return model.Tag{}, false
	}
	s = strings.TrimSuffix(s, "$")
	s = strings.TrimSpace(s)
	if len(s) >= 2 && strings.HasPrefix(s, `"`) && strings.HasSuffix(s, `"`) {
		s = strings.TrimSpace(s[1 : len(s)-1])
		s = strings.TrimSuffix(s, "$")
		s = strings.TrimSpace(s)
	}
	if s == "" {
		return model.Tag{}, false
	}
	tag, ok := model.ParseSingleTag(s)
	if !ok {
		return model.Tag{}, false
	}
	if len(tag.Text) >= 2 && strings.HasPrefix(tag.Text, `"`) && strings.HasSuffix(tag.Text, `"`) {
		unquoted := strings.TrimSpace(tag.Text[1 : len(tag.Text)-1])
		unquoted = strings.TrimSuffix(unquoted, "$")
		unquoted = strings.TrimSpace(unquoted)
		if unquoted == "" {
			return model.Tag{}, false
		}
		tag.Text = unquoted
		tag.Raw = model.FormatTag(tag.Namespace, tag.Text)
	}
	return tag, true
}

// TagPreviews fetches preview archives and exact active counts for a batch of tags
// inside a single read transaction, resolving aliases and honoring hidden visibility.
// When category is non-empty, previews and counts are restricted to active archives in that category.
func (s *Store) TagPreviews(ctx context.Context, rawTags []string, limit int, includeHidden bool, category string) (map[string]TagPreview, error) {
	if limit <= 0 {
		limit = 12
	}
	out := make(map[string]TagPreview, len(rawTags))
	if len(rawTags) == 0 {
		return out, nil
	}

	cat := strings.TrimSpace(category)

	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		cache := make(map[string]tagLookupEntry, len(rawTags))
		rawToTagID := make(map[string]int64, len(rawTags))
		seenTagID := make(map[int64]struct{}, len(rawTags))
		tagIDs := make([]int64, 0, len(rawTags))

		for _, raw := range rawTags {
			trimmed := strings.TrimSpace(raw)
			if trimmed == "" {
				continue
			}
			if _, exists := out[trimmed]; exists {
				continue
			}
			out[trimmed] = TagPreview{Archives: []model.Archive{}, Total: 0}
		}

		var catTagID int64
		if cat != "" {
			id, ok, err := resolveCategoryTagIDTx(ctx, tx, cat, includeHidden)
			if err != nil {
				return err
			}
			if !ok {
				return nil
			}
			catTagID = id
		}

		for _, raw := range rawTags {
			trimmed := strings.TrimSpace(raw)
			if trimmed == "" {
				continue
			}
			if _, exists := rawToTagID[trimmed]; exists {
				continue
			}

			tag, ok := parsePreviewTag(trimmed)
			if !ok {
				continue
			}
			tagID, hidden, found, err := findTagIDAndHiddenTx(ctx, tx, tag, cache)
			if err != nil {
				return err
			}
			if !found || (!includeHidden && hidden) {
				continue
			}
			rawToTagID[trimmed] = tagID
			if _, dup := seenTagID[tagID]; !dup {
				seenTagID[tagID] = struct{}{}
				tagIDs = append(tagIDs, tagID)
			}
		}

		if len(tagIDs) == 0 {
			return nil
		}

		var hasMissing int
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM archives WHERE missing_since > 0)`).Scan(&hasMissing); err != nil {
			return err
		}

		catExists := ""
		if catTagID != 0 {
			catExists = ` AND EXISTS (SELECT 1 FROM archive_tags cat_at WHERE cat_at.archive_id = at.archive_id AND cat_at.tag_id = ? AND cat_at.source != 'suppressed')`
		}

		counts := make(map[int64]int, len(tagIDs))
		for start := 0; start < len(tagIDs); start += sqlInChunkSize {
			chunk := tagIDs[start:min(start+sqlInChunkSize, len(tagIDs))]
			placeholders, idArgs := int64InClause(chunk)
			args := idArgs
			if catTagID != 0 {
				args = make([]any, 0, len(idArgs)+1)
				args = append(args, idArgs...)
				args = append(args, catTagID)
			}
			var countQuery string
			if hasMissing == 0 {
				countQuery = `
					SELECT at.tag_id, COUNT(*)
					FROM archive_tags at
					WHERE at.tag_id IN (` + placeholders + `)
					  AND at.source != 'suppressed'` + catExists + `
					GROUP BY at.tag_id
				`
			} else {
				countQuery = `
					SELECT at.tag_id, COUNT(*)
					FROM archive_tags at
					JOIN archives a ON a.id = at.archive_id
					WHERE at.tag_id IN (` + placeholders + `)
					  AND at.source != 'suppressed'
					  AND a.missing_since = 0` + catExists + `
					GROUP BY at.tag_id
				`
			}
			rows, err := tx.QueryContext(ctx, countQuery, args...)
			if err != nil {
				return err
			}
			for rows.Next() {
				var tid int64
				var c int
				if err := rows.Scan(&tid, &c); err != nil {
					rows.Close()
					return err
				}
				counts[tid] = c
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()
		}

		tagArchiveIDs := make(map[int64][]int64, len(tagIDs))
		uniqueIDSet := make(map[int64]struct{}, len(tagIDs)*limit)
		uniqueIDs := make([]int64, 0, len(tagIDs)*limit)

		for _, tid := range tagIDs {
			if counts[tid] <= 0 {
				continue
			}
			var qArgs []any
			if catTagID != 0 {
				qArgs = []any{tid, catTagID, limit}
			} else {
				qArgs = []any{tid, limit}
			}
			rows, err := tx.QueryContext(ctx, `
				SELECT a.id
				FROM archive_tags at
				JOIN archives a ON a.id = at.archive_id
				WHERE at.tag_id = ?
				  AND at.source != 'suppressed'
				  AND a.missing_since = 0`+catExists+`
				ORDER BY a.added_at DESC, a.id DESC
				LIMIT ?
			`, qArgs...)
			if err != nil {
				return err
			}
			var ids []int64
			for rows.Next() {
				var aid int64
				if err := rows.Scan(&aid); err != nil {
					rows.Close()
					return err
				}
				ids = append(ids, aid)
				if _, seen := uniqueIDSet[aid]; !seen {
					uniqueIDSet[aid] = struct{}{}
					uniqueIDs = append(uniqueIDs, aid)
				}
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()
			tagArchiveIDs[tid] = ids
		}

		if len(uniqueIDs) == 0 {
			return nil
		}

		recByID, err := loadArchivesByIDs(ctx, tx, uniqueIDs)
		if err != nil {
			return err
		}
		orderedRecs := make([]ArchiveRecord, 0, len(uniqueIDs))
		for _, id := range uniqueIDs {
			if rec, ok := recByID[id]; ok {
				orderedRecs = append(orderedRecs, rec)
			}
		}
		hydrated, err := hydrateArchiveRecords(ctx, tx, orderedRecs, false)
		if err != nil {
			return err
		}
		archiveByInternalID := make(map[int64]model.Archive, len(hydrated))
		for i, rec := range orderedRecs {
			archiveByInternalID[rec.InternalID] = hydrated[i]
		}

		for raw, tid := range rawToTagID {
			total := counts[tid]
			ids := tagArchiveIDs[tid]
			archives := make([]model.Archive, 0, len(ids))
			for _, aid := range ids {
				if arc, ok := archiveByInternalID[aid]; ok {
					archives = append(archives, arc)
				}
			}
			out[raw] = TagPreview{Archives: archives, Total: total}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
