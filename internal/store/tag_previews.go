package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"nana/internal/model"
)

// TagPreview holds the newest active archives carrying a tag and their total count.
type TagPreview struct {
	Archives []model.Archive
	Total    int
}

type tagLookupEntry struct {
	id     int64
	hidden bool
	found  bool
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

func findTagIDAndHiddenTx(ctx context.Context, tx *sql.Tx, tag model.Tag, cache map[string]tagLookupEntry) (int64, bool, bool, error) {
	ns := strings.ToLower(strings.TrimSpace(tag.Namespace))
	nameLower := strings.ToLower(strings.TrimSpace(tag.Text))
	cacheKey := ns + "\x00" + nameLower
	if cache != nil {
		if entry, ok := cache[cacheKey]; ok {
			return entry.id, entry.hidden, entry.found, nil
		}
	}

	if canonicalID, found, err := resolveAliasIDTx(ctx, tx, ns, nameLower); err != nil {
		return 0, false, false, err
	} else if found {
		var hiddenInt int
		qerr := tx.QueryRowContext(ctx, `SELECT is_hidden FROM tags WHERE id = ?`, canonicalID).Scan(&hiddenInt)
		if errors.Is(qerr, sql.ErrNoRows) {
			if cache != nil {
				cache[cacheKey] = tagLookupEntry{}
			}
			return 0, false, false, nil
		}
		if qerr != nil {
			return 0, false, false, qerr
		}
		entry := tagLookupEntry{id: canonicalID, hidden: hiddenInt != 0, found: true}
		if cache != nil {
			cache[cacheKey] = entry
		}
		return entry.id, entry.hidden, true, nil
	}

	var id int64
	var hiddenInt int
	err := tx.QueryRowContext(ctx, `SELECT id, is_hidden FROM tags WHERE namespace = ? AND name_lower = ?`, ns, nameLower).Scan(&id, &hiddenInt)
	if errors.Is(err, sql.ErrNoRows) {
		if cache != nil {
			cache[cacheKey] = tagLookupEntry{}
		}
		return 0, false, false, nil
	}
	if err != nil {
		return 0, false, false, err
	}
	entry := tagLookupEntry{id: id, hidden: hiddenInt != 0, found: true}
	if cache != nil {
		cache[cacheKey] = entry
	}
	return entry.id, entry.hidden, true, nil
}

// TagPreviews fetches preview archives and exact active counts for a batch of tags
// inside a single read transaction, resolving aliases and honoring hidden visibility.
func (s *Store) TagPreviews(ctx context.Context, rawTags []string, limit int, includeHidden bool) (map[string]TagPreview, error) {
	if limit <= 0 {
		limit = 12
	}
	out := make(map[string]TagPreview, len(rawTags))
	if len(rawTags) == 0 {
		return out, nil
	}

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

		counts := make(map[int64]int, len(tagIDs))
		for start := 0; start < len(tagIDs); start += sqlInChunkSize {
			chunk := tagIDs[start:min(start+sqlInChunkSize, len(tagIDs))]
			placeholders, args := int64InClause(chunk)
			rows, err := tx.QueryContext(ctx, `
				SELECT at.tag_id, COUNT(*)
				FROM archive_tags at
				JOIN archives a ON a.id = at.archive_id
				WHERE at.tag_id IN (`+placeholders+`)
				  AND at.source != 'suppressed'
				  AND a.missing_since = 0
				GROUP BY at.tag_id
			`, args...)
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
			rows, err := tx.QueryContext(ctx, `
				SELECT a.id
				FROM archive_tags at
				JOIN archives a ON a.id = at.archive_id
				WHERE at.tag_id = ?
				  AND at.source != 'suppressed'
				  AND a.missing_since = 0
				ORDER BY a.added_at DESC, a.id DESC
				LIMIT ?
			`, tid, limit)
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
