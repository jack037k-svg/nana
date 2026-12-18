package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"nana/internal/model"
)

const sqlInChunkSize = 500

// TagStats returns tag frequencies for GET /api/v1/tags.
// Results are cached in memory and only invalidated on archive/tag structural changes
// (not on reading progress, TOC, or job updates). Concurrent misses are coalesced via singleflight.
func (s *Store) TagStats(ctx context.Context, minWeight int, includeHidden bool) ([]model.TagStat, error) {
	if minWeight < 1 {
		minWeight = 1
	}

	curGen := s.tagStatsGen.Load()
	s.tagStatsMu.RLock()
	if s.tagStatsCached != nil && s.tagStatsCachedGen == curGen {
		all := s.tagStatsCached
		s.tagStatsMu.RUnlock()
		return filterTagStats(all, minWeight, includeHidden), nil
	}
	s.tagStatsMu.RUnlock()

	if err := ctx.Err(); err != nil {
		return nil, err
	}

	all, err := s.tagStatsSF.Do(curGen, func() ([]model.TagStat, error) {
		s.tagStatsMu.RLock()
		if s.tagStatsCached != nil && s.tagStatsCachedGen == curGen {
			cached := s.tagStatsCached
			s.tagStatsMu.RUnlock()
			return cached, nil
		}
		s.tagStatsMu.RUnlock()

		// Decouple shared singleflight query from any single caller's cancellation.
		qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()

		// Fast check via partial index idx_archives_missing_only: when no archives are missing
		// (the common steady state), FK ON DELETE CASCADE guarantees every archive_tags row
		// belongs to an active archive, so we can aggregate purely from tags + covering index.
		var hasMissing int
		_ = s.reader.QueryRowContext(qCtx, `SELECT EXISTS(SELECT 1 FROM archives WHERE missing_since > 0)`).Scan(&hasMissing)

		query := `
			SELECT t.namespace, t.name, COUNT(at.archive_id) AS weight, t.is_hidden
			FROM tags t
			JOIN archive_tags at ON at.tag_id = t.id AND at.source != 'suppressed'
			GROUP BY t.id
			ORDER BY weight DESC, t.namespace ASC, t.name ASC
		`
		if hasMissing != 0 {
			query = `
				SELECT t.namespace, t.name, COUNT(at.archive_id) AS weight, t.is_hidden
				FROM tags t
				JOIN archive_tags at ON at.tag_id = t.id AND at.source != 'suppressed'
				WHERE at.archive_id NOT IN (SELECT id FROM archives WHERE missing_since > 0)
				GROUP BY t.id
				ORDER BY weight DESC, t.namespace ASC, t.name ASC
			`
		}
		rows, err := s.reader.QueryContext(qCtx, query)
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		computed := make([]model.TagStat, 0, 128)
		for rows.Next() {
			var st model.TagStat
			var hiddenInt int
			if err := rows.Scan(&st.Namespace, &st.Text, &st.Weight, &hiddenInt); err != nil {
				return nil, err
			}
			st.Hidden = hiddenInt != 0
			computed = append(computed, st)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}

		s.tagStatsMu.Lock()
		if s.tagStatsGen.Load() == curGen {
			s.tagStatsCached = computed
			s.tagStatsCachedGen = curGen
		}
		s.tagStatsMu.Unlock()
		return computed, nil
	})
	if err != nil {
		return nil, err
	}

	return filterTagStats(all, minWeight, includeHidden), nil
}

func filterTagStats(all []model.TagStat, minWeight int, includeHidden bool) []model.TagStat {
	effectiveMin := minWeight
	if effectiveMin < 1 {
		effectiveMin = 1
	}
	out := make([]model.TagStat, 0, len(all))
	for _, st := range all {
		if st.Weight < effectiveMin {
			break // sorted by weight DESC; all remaining entries are lighter
		}
		if !includeHidden && st.Hidden {
			continue
		}
		out = append(out, st)
	}
	return out
}

// resolveAliasIDTx returns the canonical tag ID for (ns, nameLower) when a
// persistent merge mapping exists. Merges maintain the invariant that a
// canonical tag is never itself an alias, so one hop suffices; the bounded
// loop is defensive against corrupted cyclic mappings.
func resolveAliasIDTx(ctx context.Context, tx *sql.Tx, ns, nameLower string) (int64, bool, error) {
	curNS, curLower := ns, nameLower
	for hop := 0; hop < 16; hop++ {
		var canonicalID int64
		err := tx.QueryRowContext(ctx, `SELECT canonical_tag_id FROM tag_aliases WHERE alias_namespace = ? AND alias_name_lower = ?`, curNS, curLower).Scan(&canonicalID)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, false, nil
		}
		if err != nil {
			return 0, false, err
		}
		var cns, clower string
		err = tx.QueryRowContext(ctx, `SELECT namespace, name_lower FROM tags WHERE id = ?`, canonicalID).Scan(&cns, &clower)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, false, nil // stale alias row; treat as unmapped
		}
		if err != nil {
			return 0, false, err
		}
		// Continue only if the canonical tag is itself aliased (should not
		// happen under the merge invariant); otherwise we are done.
		var probe int64
		perr := tx.QueryRowContext(ctx, `SELECT canonical_tag_id FROM tag_aliases WHERE alias_namespace = ? AND alias_name_lower = ?`, cns, clower).Scan(&probe)
		if errors.Is(perr, sql.ErrNoRows) {
			return canonicalID, true, nil
		}
		if perr != nil {
			return 0, false, perr
		}
		curNS, curLower = cns, clower
	}
	return 0, false, fmt.Errorf("%w: tag alias cycle detected for %s:%s", ErrInvalidInput, ns, nameLower)
}

// tagSourceRank orders archive_tags sources for merge collisions. The order
// preserves existing producer semantics: manual additions beat everything,
// suppressed tombstones beat tagger/auto resurrection, tagger beats auto.
func tagSourceRank(src string) int {
	switch src {
	case "manual":
		return 3
	case "suppressed":
		return 2
	case "tagger":
		return 1
	default: // "auto"
		return 0
	}
}

func higherTagSource(a, b string) string {
	if tagSourceRank(a) >= tagSourceRank(b) {
		return a
	}
	return b
}

func ensureTagIDTx(ctx context.Context, tx *sql.Tx, tag model.Tag, tagCache map[string]int64, initialHidden bool) (int64, error) {
	ns := strings.ToLower(strings.TrimSpace(tag.Namespace))
	name := strings.TrimSpace(tag.Text)
	if name == "" {
		return 0, errors.New("empty tag name")
	}
	nameLower := strings.ToLower(name)
	cacheKey := ns + "\x00" + nameLower
	if tagCache != nil {
		if id, ok := tagCache[cacheKey]; ok {
			return id, nil
		}
	}
	// Persistent merges: an alias name resolves to its canonical tag, so every
	// producer (tagger, auto rules, manual edits, imports) attaches the
	// canonical tag and replays of the old name never resurrect it.
	if canonicalID, found, aerr := resolveAliasIDTx(ctx, tx, ns, nameLower); aerr != nil {
		return 0, aerr
	} else if found {
		if tagCache != nil {
			tagCache[cacheKey] = canonicalID
		}
		return canonicalID, nil
	}

	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE namespace = ? AND name_lower = ?`, ns, nameLower).Scan(&id)
	if err == nil {
		if tagCache != nil {
			tagCache[cacheKey] = id
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	hiddenInt := 0
	if initialHidden {
		hiddenInt = 1
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO tags (namespace, name, name_lower, is_hidden) VALUES (?, ?, ?, ?)`, ns, name, nameLower, hiddenInt)
	if err != nil {
		// Handle concurrent/duplicate insert gracefully.
		if err2 := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE namespace = ? AND name_lower = ?`, ns, nameLower).Scan(&id); err2 == nil {
			if tagCache != nil {
				tagCache[cacheKey] = id
			}
			return id, nil
		}
		return 0, err
	}
	id, err = res.LastInsertId()
	if err == nil && tagCache != nil {
		tagCache[cacheKey] = id
	}
	return id, err
}

func loadDesiredAndExistingTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, tags []model.Tag, tagCache map[string]int64) (map[int64]struct{}, map[int64]string, map[int64]bool, error) {
	desired := make(map[int64]struct{}, len(tags))
	for _, t := range tags {
		if strings.TrimSpace(t.Text) == "" {
			continue
		}
		tid, err := ensureTagIDTx(ctx, tx, t, tagCache, false)
		if err != nil {
			return nil, nil, nil, err
		}
		desired[tid] = struct{}{}
	}

	existing := make(map[int64]string)
	hiddenByID := make(map[int64]bool)
	rows, err := tx.QueryContext(ctx, `SELECT at.tag_id, at.source, t.is_hidden FROM archive_tags at JOIN tags t ON t.id = at.tag_id WHERE at.archive_id = ?`, archiveID)
	if err != nil {
		return nil, nil, nil, err
	}
	for rows.Next() {
		var tid int64
		var src string
		var hiddenInt int
		if err := rows.Scan(&tid, &src, &hiddenInt); err != nil {
			rows.Close()
			return nil, nil, nil, err
		}
		existing[tid] = src
		hiddenByID[tid] = hiddenInt != 0
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, nil, nil, err
	}
	rows.Close()
	return desired, existing, hiddenByID, nil
}

// applyAutoTagsTx reconciles 'auto' tags without overriding 'manual', 'tagger', or 'suppressed' entries.
// Returns changed=true if any archive_tags row was inserted or deleted.
func applyAutoTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, autoTags []model.Tag, tagCache map[string]int64) (bool, error) {
	desired, existing, _, err := loadDesiredAndExistingTagsTx(ctx, tx, archiveID, autoTags, tagCache)
	if err != nil {
		return false, err
	}

	changed := false
	// Remove stale auto tags no longer produced by path rules.
	for tid, src := range existing {
		if src == "auto" {
			if _, ok := desired[tid]; !ok {
				if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tid); err != nil {
					return false, err
				}
				changed = true
			}
		}
	}

	// Insert new auto tags unless already manual or suppressed.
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

// replaceUserTagsTx applies user-submitted tags while marking removed auto tags as 'suppressed'.
func replaceUserTagsTx(ctx context.Context, tx *sql.Tx, archiveID int64, wantTags []model.Tag, tagCache map[string]int64) error {
	desired, existing, hiddenByID, err := loadDesiredAndExistingTagsTx(ctx, tx, archiveID, wantTags, tagCache)
	if err != nil {
		return err
	}

	for tid, src := range existing {
		if _, keep := desired[tid]; !keep {
			if hiddenByID[tid] {
				continue // globally hidden tags are outside the visible replacement set; preserve their rows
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

// TaggerReconcileResult reports how a tagger reconcile changed an archive's tags.
// Already-tagger tags in the desired set appear in none of the lists (kept as-is).
type TaggerReconcileResult struct {
	Inserted        []model.Tag
	Deleted         []model.Tag
	SkippedExisting []model.Tag
	Suppressed      []model.Tag
}

// ReconcileTaggerTags makes the 'tagger'-owned tags of one archive match the desired set.
// Tags absent from the archive are inserted as 'tagger'; stale 'tagger' rows are deleted.
// Rows owned by any other source ('manual', 'auto') and 'suppressed' tombstones are never
// modified, so user edits always win over the tagger's desired set.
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
		desiredByID := make(map[int64]model.Tag, len(unique))
		for _, t := range unique {
			tid, err := ensureTagIDTx(ctx, tx, t, tagCache, true)
			if err != nil {
				return err
			}
			ns := strings.ToLower(strings.TrimSpace(t.Namespace))
			text := strings.TrimSpace(t.Text)
			desiredByID[tid] = model.Tag{
				Raw:       model.FormatTag(ns, text),
				Namespace: ns,
				Text:      text,
				Source:    "tagger",
			}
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

func syncArchiveFTSTx(ctx context.Context, tx *sql.Tx, archiveID int64) error {
	var title, summary string
	if err := tx.QueryRowContext(ctx, `SELECT title, summary FROM archives WHERE id = ?`, archiveID).Scan(&title, &summary); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT t.namespace, t.name, al.alias_namespace, al.alias_name_lower
		FROM archive_tags at
		JOIN tags t ON t.id = at.tag_id
		LEFT JOIN tag_aliases al ON al.canonical_tag_id = t.id
		WHERE at.archive_id = ? AND at.source != 'suppressed' AND t.is_hidden = 0
	`, archiveID)
	if err != nil {
		return err
	}
	var tagParts []string
	for rows.Next() {
		var ns, name string
		var aliasNS, aliasLower sql.NullString
		if err := rows.Scan(&ns, &name, &aliasNS, &aliasLower); err != nil {
			rows.Close()
			return err
		}
		if ns != "" {
			tagParts = append(tagParts, model.FormatTag(ns, name), name)
		} else {
			tagParts = append(tagParts, name)
		}
		// Alias names are indexed alongside the canonical tag so free-text
		// searches by an old spelling still hit (synonym semantics).
		if aliasLower.Valid && aliasLower.String != "" {
			if aliasNS.Valid && aliasNS.String != "" {
				tagParts = append(tagParts, model.FormatTag(aliasNS.String, aliasLower.String))
			}
			tagParts = append(tagParts, aliasLower.String)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	if _, err := tx.ExecContext(ctx, `DELETE FROM archives_fts WHERE rowid = ?`, archiveID); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO archives_fts(rowid, title, summary, tags_text) VALUES (?, ?, ?, ?)
	`, archiveID, title, summary, strings.Join(tagParts, " "))
	return err
}

func loadArchivesByIDs(ctx context.Context, q queryer, ids []int64) (map[int64]ArchiveRecord, error) {
	recByID := make(map[int64]ArchiveRecord, len(ids))
	if len(ids) == 0 {
		return recByID, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		ph, phArgs := int64InClause(chunk)
		rows, err := q.QueryContext(ctx, `
			SELECT `+archiveSelectCols+`
			FROM archives WHERE id IN (`+ph+`)
		`, phArgs...)
		if err != nil {
			return nil, err
		}
		recs, err := scanArchiveRecords(rows)
		rows.Close()
		if err != nil {
			return nil, err
		}
		for _, rec := range recs {
			recByID[rec.InternalID] = rec
		}
	}
	return recByID, nil
}

func loadTagsForArchives(ctx context.Context, q queryer, ids []int64) (map[int64][]model.Tag, map[int64][]model.Tag, error) {
	result := make(map[int64][]model.Tag, len(ids))
	hiddenResult := make(map[int64][]model.Tag, len(ids))
	if len(ids) == 0 {
		return result, hiddenResult, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		placeholders, args := int64InClause(chunk)
		rows, err := q.QueryContext(ctx, `
			SELECT at.archive_id, t.namespace, t.name, at.source, t.is_hidden
			FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id IN (`+placeholders+`) AND at.source != 'suppressed'
			ORDER BY t.namespace ASC, t.name ASC
		`, args...)
		if err != nil {
			return nil, nil, err
		}
		for rows.Next() {
			var aid int64
			var ns, name, src string
			var hiddenInt int
			if err := rows.Scan(&aid, &ns, &name, &src, &hiddenInt); err != nil {
				rows.Close()
				return nil, nil, err
			}
			tag := model.Tag{
				Raw:       model.FormatTag(ns, name),
				Namespace: ns,
				Text:      name,
				Source:    src,
			}
			if hiddenInt != 0 {
				hiddenResult[aid] = append(hiddenResult[aid], tag)
			} else {
				result[aid] = append(result[aid], tag)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, nil, err
		}
		rows.Close()
	}
	return result, hiddenResult, nil
}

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
// must be provided: an explicit tag list (individual toggles) or criteria
// (bulk changes computed from current weights inside the write transaction).
// Returns the number of tags whose flag actually changed. Affected archives
// have their FTS rows rebuilt in the same transaction.
func (s *Store) SetTagsVisibility(ctx context.Context, hidden bool, tags []model.Tag, criteria *TagVisibilityCriteria) (int, error) {
	if len(tags) == 0 && criteria == nil {
		return 0, fmt.Errorf("%w: at least one tag or criteria is required", ErrInvalidInput)
	}
	hiddenInt := 0
	if hidden {
		hiddenInt = 1
	}
	changedCount := 0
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
			seen := make(map[int64]bool)
			for _, t := range dedupeTags(tags) {
				if strings.EqualFold(strings.TrimSpace(t.Namespace), "date_added") {
					continue
				}
				id, found, err := findTagIDTx(ctx, tx, t)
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
		for _, aid := range affectedIDs {
			if err := syncArchiveFTSTx(ctx, tx, aid); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return changedCount, nil
}

// TagMergeResult reports how a persistent tag merge changed the library.
type TagMergeResult struct {
	// UpdatedArchives is the number of distinct archives whose archive_tags
	// rows were rewritten or removed by the merge.
	UpdatedArchives int
	// MergedTags is the number of source tags (deduplicated by raw name) that
	// were merged into the target; sources already resolving to the target
	// are skipped and not counted.
	MergedTags int
}

// MergeTags permanently merges source tags into a target tag: existing
// archive_tags rows are rewritten to the target (collisions keep the higher
// ranked source per tagSourceRank), alias mappings alias->target are stored
// so future producer writes resolve to the target, existing aliases of a
// merged source are repointed, and merged source tags are hidden. The target
// is created (visible) when it does not exist yet, which doubles as rename
// (including across namespaces). Affected archives plus archives already
// carrying the target get their FTS rows rebuilt in the same transaction.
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

	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		tagCache := make(map[string]int64, 4)
		// Create/resolve the target first: alias rows reference it by FK.
		// ensureTagIDTx resolves the target through existing aliases too.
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

			// Effective source: follow an existing alias to its canonical
			// tag; otherwise use the tag row itself when present.
			var effID int64
			if canonicalID, found, aerr := resolveAliasIDTx(ctx, tx, srcNS, srcLower); aerr != nil {
				return aerr
			} else if found {
				effID = canonicalID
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
				continue // already resolves to the target
			}

			// Record the persistent mapping for this exact spelling, even
			// when no tag row exists yet (prevents resurrection by name).
			if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO tag_aliases (alias_namespace, alias_name_lower, canonical_tag_id) VALUES (?, ?, ?)`, srcNS, srcLower, targetID); err != nil {
				return err
			}
			merged++

			if effID == 0 || processedSourceIDs[effID] {
				continue
			}
			processedSourceIDs[effID] = true

			// Repoint every existing alias of the merged source so chains
			// never form (canonical tags are never aliases themselves).
			if _, err := tx.ExecContext(ctx, `UPDATE tag_aliases SET canonical_tag_id = ? WHERE canonical_tag_id = ?`, targetID, effID); err != nil {
				return err
			}

			rows, err := tx.QueryContext(ctx, `SELECT archive_id, source FROM archive_tags WHERE tag_id = ?`, effID)
			if err != nil {
				return err
			}
			type sourceRow struct {
				archiveID int64
				source    string
			}
			var srows []sourceRow
			for rows.Next() {
				var r sourceRow
				if err := rows.Scan(&r.archiveID, &r.source); err != nil {
					rows.Close()
					return err
				}
				srows = append(srows, r)
			}
			if err := rows.Err(); err != nil {
				rows.Close()
				return err
			}
			rows.Close()

			for _, r := range srows {
				updatedArchives[r.archiveID] = true
				tgtSrc, exists, serr := archiveTagSourceTx(ctx, tx, r.archiveID, targetID)
				if serr != nil {
					return serr
				}
				if !exists {
					if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET tag_id = ? WHERE archive_id = ? AND tag_id = ?`, targetID, r.archiveID, effID); err != nil {
						return err
					}
					continue
				}
				keep := higherTagSource(r.source, tgtSrc)
				if _, err := tx.ExecContext(ctx, `UPDATE archive_tags SET source = ? WHERE archive_id = ? AND tag_id = ?`, keep, r.archiveID, targetID); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `DELETE FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, r.archiveID, effID); err != nil {
					return err
				}
			}

			// Hide the merged source tag itself (rows are gone, so it also
			// drops out of tag statistics; hiding is defensive).
			if _, err := tx.ExecContext(ctx, `UPDATE tags SET is_hidden = 1 WHERE id = ?`, effID); err != nil {
				return err
			}
		}

		if merged == 0 {
			return fmt.Errorf("%w: all source tags already resolve to the target tag", ErrInvalidInput)
		}
		result.MergedTags = merged
		result.UpdatedArchives = len(updatedArchives)

		// FTS rebuild set: archives whose rows changed, plus archives that
		// already carry the target (they gain the alias spellings in FTS).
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
		for _, aid := range ftsIDs {
			if err := syncArchiveFTSTx(ctx, tx, aid); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return TagMergeResult{}, err
	}
	return result, nil
}

func loadTocForArchives(ctx context.Context, q queryer, ids []int64) (map[int64][]model.TocEntry, error) {
	result := make(map[int64][]model.TocEntry, len(ids))
	if len(ids) == 0 {
		return result, nil
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		placeholders, args := int64InClause(chunk)
		rows, err := q.QueryContext(ctx, `
			SELECT archive_id, page, name
			FROM archive_toc
			WHERE archive_id IN (`+placeholders+`)
			ORDER BY page ASC
		`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var aid int64
			var entry model.TocEntry
			if err := rows.Scan(&aid, &entry.Page, &entry.Name); err != nil {
				rows.Close()
				return nil, err
			}
			result[aid] = append(result[aid], entry)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, err
		}
		rows.Close()
	}
	return result, nil
}

func int64InClause(ids []int64) (string, []any) {
	var b strings.Builder
	args := make([]any, len(ids))
	for i, id := range ids {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('?')
		args[i] = id
	}
	return b.String(), args
}

// ArchiveTagDelta describes tag additions/removals for one archive in a batch update.
type ArchiveTagDelta struct {
	PublicID string
	Add      []model.Tag
	Remove   []model.Tag
}

// BatchUpdateArchiveTags applies per-archive tag additions/removals atomically.
// Add semantics: absent -> manual insert, suppressed -> manual, manual/auto/tagger -> unchanged.
// Remove semantics: manual -> delete, auto/tagger -> suppressed, suppressed/absent -> unchanged.
// These mirror replaceUserTagsTx so single and batch updates behave identically.
func (s *Store) BatchUpdateArchiveTags(ctx context.Context, updates []ArchiveTagDelta) (int, error) {
	if len(updates) == 0 {
		return 0, fmt.Errorf("%w: at least one update is required", ErrInvalidInput)
	}
	seenIDs := make(map[string]struct{}, len(updates))
	for _, u := range updates {
		if strings.TrimSpace(u.PublicID) == "" {
			return 0, fmt.Errorf("%w: archive id is required", ErrInvalidInput)
		}
		if _, dup := seenIDs[u.PublicID]; dup {
			return 0, fmt.Errorf("%w: duplicate archive id %q", ErrInvalidInput, u.PublicID)
		}
		seenIDs[u.PublicID] = struct{}{}
		if err := validateTagDelta(u); err != nil {
			return 0, err
		}
	}

	err := s.withTagWriteTx(ctx, func(tx *sql.Tx) error {
		idsByPublic := make(map[string]int64, len(updates))
		for _, u := range updates {
			var internalID int64
			err := tx.QueryRowContext(ctx, `SELECT id FROM archives WHERE public_id = ? AND missing_since = 0`, u.PublicID).Scan(&internalID)
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			if err != nil {
				return err
			}
			idsByPublic[u.PublicID] = internalID
		}

		tagCache := make(map[string]int64, 128)
		for _, u := range updates {
			internalID := idsByPublic[u.PublicID]
			changed, err := applyTagDeltaTx(ctx, tx, internalID, u, tagCache)
			if err != nil {
				return err
			}
			if changed {
				if err := syncArchiveFTSTx(ctx, tx, internalID); err != nil {
					return err
				}
			}
		}
		return nil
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

func validateBatchTag(t model.Tag) (string, error) {
	if strings.TrimSpace(t.Text) == "" {
		return "", fmt.Errorf("%w: tag text is required", ErrInvalidInput)
	}
	if strings.EqualFold(strings.TrimSpace(t.Namespace), "date_added") {
		return "", fmt.Errorf("%w: tag namespace %q is reserved", ErrInvalidInput, "date_added")
	}
	return model.TagKey(t.Namespace, t.Text), nil
}

func applyTagDeltaTx(ctx context.Context, tx *sql.Tx, archiveID int64, u ArchiveTagDelta, tagCache map[string]int64) (bool, error) {
	changed := false

	for _, t := range dedupeTags(u.Remove) {
		tagID, found, err := findTagIDTx(ctx, tx, t)
		if err != nil {
			return false, err
		}
		if !found {
			continue
		}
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

	for _, t := range dedupeTags(u.Add) {
		tagID, err := ensureTagIDTx(ctx, tx, t, tagCache, false)
		if err != nil {
			return false, err
		}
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

func dedupeTags(tags []model.Tag) []model.Tag {
	if len(tags) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(tags))
	out := make([]model.Tag, 0, len(tags))
	for _, t := range tags {
		k := model.TagKey(t.Namespace, t.Text)
		if _, ok := seen[k]; ok {
			continue
		}
		seen[k] = struct{}{}
		out = append(out, t)
	}
	return out
}

// findRawTagIDTx looks up a tag row by exact (namespace, name_lower) without
// alias resolution.
func findRawTagIDTx(ctx context.Context, tx *sql.Tx, ns, nameLower string) (int64, bool, error) {
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE namespace = ? AND name_lower = ?`, ns, nameLower).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	return id, true, nil
}

// findTagIDTx resolves a tag addressed by API clients: alias spellings map
// to their canonical tag, so batch removals and visibility changes behave
// consistently when given an old name.
func findTagIDTx(ctx context.Context, tx *sql.Tx, tag model.Tag) (int64, bool, error) {
	ns := strings.ToLower(strings.TrimSpace(tag.Namespace))
	nameLower := strings.ToLower(strings.TrimSpace(tag.Text))
	if canonicalID, found, err := resolveAliasIDTx(ctx, tx, ns, nameLower); err != nil {
		return 0, false, err
	} else if found {
		return canonicalID, true, nil
	}
	return findRawTagIDTx(ctx, tx, ns, nameLower)
}

func archiveTagSourceTx(ctx context.Context, tx *sql.Tx, archiveID, tagID int64) (string, bool, error) {
	var src string
	err := tx.QueryRowContext(ctx, `SELECT source FROM archive_tags WHERE archive_id = ? AND tag_id = ?`, archiveID, tagID).Scan(&src)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return src, true, nil
}

func stringInClause(vals []string) (string, []any) {
	var b strings.Builder
	args := make([]any, len(vals))
	for i, v := range vals {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('?')
		args[i] = v
	}
	return b.String(), args
}
