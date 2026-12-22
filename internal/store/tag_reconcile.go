package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"

	"nana/internal/model"
)

func loadDesiredAndExistingTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, tags []model.Tag, tagCache map[string]int64) (map[int64]struct{}, map[int64]string, map[int64]bool, map[int64]string, error) {
	desired := make(map[int64]struct{}, len(tags))
	for _, t := range tags {
		if strings.TrimSpace(t.Text) == "" {
			continue
		}
		tid, err := ensureTagIDTx(ctx, tx, t, tagCache, false)
		if err != nil {
			return nil, nil, nil, nil, err
		}
		desired[tid] = struct{}{}
	}

	existing := make(map[int64]string)
	hiddenByID := make(map[int64]bool)
	nsByID := make(map[int64]string)
	rows, err := tx.QueryContext(ctx, `SELECT at.tag_id, at.source, t.is_hidden, t.namespace FROM archive_tags at JOIN tags t ON t.id = at.tag_id WHERE at.archive_id = ?`, archiveID)
	if err != nil {
		return nil, nil, nil, nil, err
	}
	for rows.Next() {
		var tid int64
		var src, ns string
		var hiddenInt int
		if err := rows.Scan(&tid, &src, &hiddenInt, &ns); err != nil {
			rows.Close()
			return nil, nil, nil, nil, err
		}
		existing[tid] = src
		hiddenByID[tid] = hiddenInt != 0
		nsByID[tid] = ns
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, nil, nil, nil, err
	}
	rows.Close()
	return desired, existing, hiddenByID, nsByID, nil
}

// applyAutoTagsTx reconciles 'auto' tags without overriding 'manual', 'tagger',
// 'suppressed' entries, or reserved 'date_added' tags.
func applyAutoTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, autoTags []model.Tag, tagCache map[string]int64) (bool, error) {
	desired, existing, _, nsByID, err := loadDesiredAndExistingTagsTx(ctx, tx, archiveID, autoTags, tagCache)
	if err != nil {
		return false, err
	}

	changed := false
	for tid, src := range existing {
		if src == "auto" && nsByID[tid] != "date_added" {
			if _, ok := desired[tid]; !ok {
				if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return false, err
				}
				changed = true
			}
		}
	}

	for tid := range desired {
		if _, exists := existing[tid]; exists {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'auto')`, archiveID, tid); err != nil {
			return false, err
		}
		changed = true
	}
	return changed, nil
}

// replaceUserTagsTx applies user-submitted tags while marking removed auto/tagger tags as 'suppressed'.
func replaceUserTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, wantTags []model.Tag, tagCache map[string]int64) error {
	desired, existing, hiddenByID, _, err := loadDesiredAndExistingTagsTx(ctx, tx, archiveID, wantTags, tagCache)
	if err != nil {
		return err
	}

	for tid, src := range existing {
		if _, keep := desired[tid]; !keep {
			if hiddenByID[tid] {
				continue // globally hidden tags are outside the visible replacement set
			}
			switch src {
			case "auto", "tagger":
				if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'suppressed' WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return err
				}
			case "manual":
				if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return err
				}
			}
		}
	}

	for tid := range desired {
		src, exists := existing[tid]
		if !exists {
			if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'manual')`, archiveID, tid); err != nil {
				return err
			}
		} else if src == "suppressed" {
			if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'manual' WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
				return err
			}
		}
	}
	return nil
}

// ApplyUploadMetadata updates optional title/summary and additively attaches user-supplied tags
// without suppressing path-rule auto tags or date_added.
func (s *Store) ApplyUploadMetadata(ctx context.Context, publicID string, title, summary *string, addTags []model.Tag) error {
	return s.execWriteTx(ctx, len(addTags) > 0, func(tx *sql.Tx) error {
		var internalID, curAddedAt int64
		var curTitle, curTitleSource, curSummary string
		err := tx.QueryRowContext(ctx, `SELECT id, title, title_source, summary, added_at FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).
			Scan(&internalID, &curTitle, &curTitleSource, &curSummary, &curAddedAt)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}

		newTitle, newTitleSource := curTitle, curTitleSource
		titleChanged := false
		if title != nil {
			if trimmed := strings.TrimSpace(*title); trimmed != "" && trimmed != curTitle {
				newTitle = trimmed
				newTitleSource = "manual"
				titleChanged = true
			}
		}
		newSummary := curSummary
		summaryChanged := false
		if summary != nil && *summary != curSummary {
			newSummary = *summary
			summaryChanged = true
		}
		newAddedAt := addedAtFromTags(addTags, curAddedAt)

		tagsChanged := false
		tagCache := make(map[string]int64, len(addTags))
		for _, t := range dedupeTags(addTags) {
			if strings.TrimSpace(t.Text) == "" {
				continue
			}
			tid, err := ensureTagIDTx(ctx, tx, t, tagCache, false)
			if err != nil {
				return err
			}
			src, exists, err := archiveTagSourceTx(ctx, tx, internalID, tid)
			if err != nil {
				return err
			}
			switch {
			case !exists:
				if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'manual')`, internalID, tid); err != nil {
					return err
				}
				tagsChanged = true
			case src == "suppressed":
				if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'manual' WHERE archive_id = ? AND tag_id = ?`, internalID, tid); err != nil {
					return err
				}
				tagsChanged = true
			}
		}

		if titleChanged || summaryChanged || newAddedAt != curAddedAt {
			if _, err := tx.ExecContext(ctx, `
				UPDATE archives
				SET title = ?, title_sort_key = ?, title_source = ?, summary = ?, added_at = ?
				WHERE id = ?
			`, newTitle, model.NaturalSortKey(newTitle), newTitleSource, newSummary, newAddedAt, internalID); err != nil {
				return err
			}
		}
		if titleChanged || summaryChanged || tagsChanged {
			return syncArchiveFTSTx(ctx, tx, internalID)
		}
		return nil
	})
}

// TaggerReconcileResult reports how a tagger reconcile changed an archive's tags.
type TaggerReconcileResult struct {
	Inserted        []model.Tag
	Deleted         []model.Tag
	SkippedExisting []model.Tag
	Suppressed      []model.Tag
}

// ReconcileTaggerTags makes the 'tagger'-owned tags of one archive match the desired set.
func (s *Store) ReconcileTaggerTags(ctx context.Context, publicID string, desired []model.Tag) (TaggerReconcileResult, error) {
	result := TaggerReconcileResult{
		Inserted:        []model.Tag{},
		Deleted:         []model.Tag{},
		SkippedExisting: []model.Tag{},
		Suppressed:      []model.Tag{},
	}

	seen := make(map[string]struct{}, len(desired))
	unique := make([]model.Tag, 0, len(desired))
	for _, t := range desired {
		key, err := validateBatchTag(t)
		if err != nil {
			return result, err
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		unique = append(unique, t)
	}

	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		var internalID int64
		err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ? AND missing_since = 0`, publicID).Scan(&internalID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}

		tagCache := make(map[string]int64, len(unique))
		canonByID := make(map[int64]model.Tag, len(unique))
		desiredByID := make(map[int64]model.Tag, len(unique))
		for _, t := range unique {
			tid, err := ensureTagIDTx(ctx, tx, t, tagCache, true)
			if err != nil {
				return err
			}
			canon, ok := canonByID[tid]
			if !ok {
				canon, err = canonicalTagByIDTx(ctx, tx, tid)
				if err != nil {
					return err
				}
				canon.Source = "tagger"
				canonByID[tid] = canon
			}
			desiredByID[tid] = canon
		}

		type existingTag struct {
			src string
			tag model.Tag
		}
		existing := make(map[int64]existingTag)
		rows, err := tx.QueryContext(ctx, `
			SELECT at.tag_id, at.source, t.namespace, t.name
			FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id = ?
		`, internalID)
		if err != nil {
			return err
		}
		for rows.Next() {
			var tid int64
			var src, ns, name string
			if err := rows.Scan(&tid, &src, &ns, &name); err != nil {
				rows.Close()
				return err
			}
			existing[tid] = existingTag{src: src, tag: model.Tag{
				Raw:       model.FormatTag(ns, name),
				Namespace: ns,
				Text:      name,
				Source:    src,
			}}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()

		changed := false
		for tid, tag := range desiredByID {
			ex, ok := existing[tid]
			switch {
			case !ok:
				if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'tagger')`, internalID, tid); err != nil {
					return err
				}
				result.Inserted = append(result.Inserted, tag)
				changed = true
			case ex.src == "suppressed":
				result.Suppressed = append(result.Suppressed, tag)
			case ex.src != "tagger":
				result.SkippedExisting = append(result.SkippedExisting, ex.tag)
			}
		}
		for tid, ex := range existing {
			if ex.src != "tagger" {
				continue
			}
			if _, keep := desiredByID[tid]; keep {
				continue
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, internalID, tid); err != nil {
				return err
			}
			result.Deleted = append(result.Deleted, ex.tag)
			changed = true
		}

		if changed {
			return syncArchiveFTSTx(ctx, tx, internalID)
		}
		return nil
	})
	if err != nil {
		return TaggerReconcileResult{}, err
	}

	sortTagsByNamespaceText := func(tags []model.Tag) {
		sort.Slice(tags, func(i, j int) bool {
			if tags[i].Namespace != tags[j].Namespace {
				return tags[i].Namespace < tags[j].Namespace
			}
			return tags[i].Text < tags[j].Text
		})
	}
	sortTagsByNamespaceText(result.Inserted)
	sortTagsByNamespaceText(result.Deleted)
	sortTagsByNamespaceText(result.SkippedExisting)
	sortTagsByNamespaceText(result.Suppressed)
	return result, nil
}

// ArchiveTagDelta describes tag additions/removals for one archive in a batch update.
type ArchiveTagDelta struct {
	PublicID string
	Add      []model.Tag
	Remove   []model.Tag
}

// BatchUpdateArchiveTags applies per-archive tag additions/removals atomically.
func (s *Store) BatchUpdateArchiveTags(ctx context.Context, updates []ArchiveTagDelta) (int, error) {
	if len(updates) == 0 {
		return 0, fmt.Errorf("%w: at least one update is required", ErrInvalidInput)
	}
	seenIDs := make(map[string]struct{}, len(updates))
	pubIDs := make([]string, 0, len(updates))
	for _, u := range updates {
		if strings.TrimSpace(u.PublicID) == "" {
			return 0, fmt.Errorf("%w: archive id is required", ErrInvalidInput)
		}
		if _, dup := seenIDs[u.PublicID]; dup {
			return 0, fmt.Errorf("%w: duplicate archive id %q", ErrInvalidInput, u.PublicID)
		}
		seenIDs[u.PublicID] = struct{}{}
		pubIDs = append(pubIDs, u.PublicID)
		if err := validateTagDelta(u); err != nil {
			return 0, err
		}
	}

	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		idsByPublic := make(map[string]int64, len(updates))
		for start := 0; start < len(pubIDs); start += sqlInChunkSize {
			chunk := pubIDs[start:min(start+sqlInChunkSize, len(pubIDs))]
			ph, phArgs := stringArgsInClause(chunk)
			rows, err := tx.QueryContext(ctx, `SELECT public_id, id FROM archives WHERE public_id IN (`+ph+`) AND missing_since = 0`, phArgs...)
			if err != nil {
				return err
			}
			for rows.Next() {
				var pub string
				var id int64
				if err := rows.Scan(&pub, &id); err != nil {
					rows.Close()
					return err
				}
				idsByPublic[pub] = id
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()
		}
		if len(idsByPublic) != len(updates) {
			return ErrNotFound
		}

		tagCache := make(map[string]int64, 128)
		var changedIDs []int64
		for _, u := range updates {
			internalID := idsByPublic[u.PublicID]
			changed, err := applyTagDeltaTx(ctx, tx, internalID, u, tagCache)
			if err != nil {
				return err
			}
			if changed {
				changedIDs = append(changedIDs, internalID)
			}
		}
		return syncArchivesFTSBatchTx(ctx, tx, changedIDs)
	})
	if err != nil {
		return 0, err
	}
	return len(updates), nil
}

func validateTagDelta(u ArchiveTagDelta) error {
	if len(u.Add) == 0 && len(u.Remove) == 0 {
		return fmt.Errorf("%w: at least one of add or remove is required for archive %q", ErrInvalidInput, u.PublicID)
	}
	keys := make(map[string]string, len(u.Add)+len(u.Remove))
	for _, t := range u.Add {
		key, err := validateBatchTag(t)
		if err != nil {
			return err
		}
		keys[key] = "add"
	}
	for _, t := range u.Remove {
		key, err := validateBatchTag(t)
		if err != nil {
			return err
		}
		if prev, ok := keys[key]; ok && prev == "add" {
			return fmt.Errorf("%w: tag %q is in both add and remove for archive %q", ErrInvalidInput, model.FormatTag(t.Namespace, t.Text), u.PublicID)
		}
		keys[key] = "remove"
	}
	return nil
}

func applyTagDeltaTx(ctx context.Context, tx *sql.Tx, archiveID int64, u ArchiveTagDelta, tagCache map[string]int64) (bool, error) {
	// Resolve both add and remove through aliases first so alias/canonical overlaps are rejected.
	removeIDs := make([]int64, 0, len(u.Remove))
	removeSet := make(map[int64]struct{}, len(u.Remove))
	for _, t := range dedupeTags(u.Remove) {
		tagID, found, err := findTagIDTx(ctx, tx, t, tagCache)
		if err != nil {
			return false, err
		}
		if !found {
			continue
		}
		if _, dup := removeSet[tagID]; !dup {
			removeSet[tagID] = struct{}{}
			removeIDs = append(removeIDs, tagID)
		}
	}

	addIDs := make([]int64, 0, len(u.Add))
	addSet := make(map[int64]struct{}, len(u.Add))
	for _, t := range dedupeTags(u.Add) {
		tagID, err := ensureTagIDTx(ctx, tx, t, tagCache, false)
		if err != nil {
			return false, err
		}
		if _, conflict := removeSet[tagID]; conflict {
			return false, fmt.Errorf("%w: tag %q is in both add and remove for archive %q", ErrInvalidInput, model.FormatTag(t.Namespace, t.Text), u.PublicID)
		}
		if _, dup := addSet[tagID]; !dup {
			addSet[tagID] = struct{}{}
			addIDs = append(addIDs, tagID)
		}
	}

	changed := false
	for _, tagID := range removeIDs {
		src, exists, err := archiveTagSourceTx(ctx, tx, archiveID, tagID)
		if err != nil {
			return false, err
		}
		if !exists {
			continue
		}
		switch src {
		case "manual":
			if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tagID); err != nil {
				return false, err
			}
			changed = true
		case "auto", "tagger":
			if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'suppressed' WHERE archive_id = ? AND tag_id = ?`, archiveID, tagID); err != nil {
				return false, err
			}
			changed = true
		}
	}

	for _, tagID := range addIDs {
		src, exists, err := archiveTagSourceTx(ctx, tx, archiveID, tagID)
		if err != nil {
			return false, err
		}
		switch {
		case !exists:
			if _, err := tx.ExecContext(ctx, `INSERT INTO archive_tags (archive_id, tag_id, source) VALUES (?, ?, 'manual')`, archiveID, tagID); err != nil {
				return false, err
			}
			changed = true
		case src == "suppressed":
			if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = 'manual' WHERE archive_id = ? AND tag_id = ?`, archiveID, tagID); err != nil {
				return false, err
			}
			changed = true
		}
	}
	return changed, nil
}
