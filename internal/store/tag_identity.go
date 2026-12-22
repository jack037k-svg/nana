package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"nana/internal/model"
)

const sqlInChunkSize = 500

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

// tagSourceRank orders archive_tags sources for merge collisions.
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
		return 0, fmt.Errorf("%w: empty tag name", ErrInvalidInput)
	}
	nameLower := strings.ToLower(name)
	cacheKey := ns + "\x00" + nameLower
	if tagCache != nil {
		if id, ok := tagCache[cacheKey]; ok {
			return id, nil
		}
	}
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

func canonicalTagByIDTx(ctx context.Context, tx *sql.Tx, id int64) (model.Tag, error) {
	var ns, name string
	err := tx.QueryRowContext(ctx, `SELECT namespace, name FROM tags WHERE id = ?`, id).Scan(&ns, &name)
	if err != nil {
		return model.Tag{}, err
	}
	return model.Tag{
		Raw:       model.FormatTag(ns, name),
		Namespace: ns,
		Text:      name,
	}, nil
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

// findTagIDTx resolves a tag addressed by API clients through tag_aliases with optional read-through cache.
func findTagIDTx(ctx context.Context, tx *sql.Tx, tag model.Tag, tagCache map[string]int64) (int64, bool, error) {
	ns := strings.ToLower(strings.TrimSpace(tag.Namespace))
	nameLower := strings.ToLower(strings.TrimSpace(tag.Text))
	cacheKey := ns + "\x00" + nameLower
	if tagCache != nil {
		if id, ok := tagCache[cacheKey]; ok {
			return id, id != 0, nil
		}
	}
	if canonicalID, found, err := resolveAliasIDTx(ctx, tx, ns, nameLower); err != nil {
		return 0, false, err
	} else if found {
		if tagCache != nil {
			tagCache[cacheKey] = canonicalID
		}
		return canonicalID, true, nil
	}
	id, found, err := findRawTagIDTx(ctx, tx, ns, nameLower)
	if err == nil && tagCache != nil && found {
		tagCache[cacheKey] = id
	}
	return id, found, err
}

type tagLookupEntry struct {
	id     int64
	hidden bool
	found  bool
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

func resolveCategoryTagIDTx(ctx context.Context, tx *sql.Tx, category string, includeHidden bool) (int64, bool, error) {
	trimmed := strings.TrimSpace(category)
	if trimmed == "" {
		return 0, false, nil
	}
	id, hidden, found, err := findTagIDAndHiddenTx(ctx, tx, model.Tag{Namespace: "category", Text: trimmed}, nil)
	if err != nil {
		return 0, false, err
	}
	if !found || (!includeHidden && hidden) {
		return 0, false, nil
	}
	return id, true, nil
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

func stringArgsInClause(vals []string) (string, []any) {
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
