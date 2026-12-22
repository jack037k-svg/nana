package store

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"nana/internal/model"
)

// TagStats returns tag frequencies for GET /api/v1/tags.
// Results are cached in memory per generation (global and per-category, capped at maxTagStatsCatCache)
// and only invalidated on archive/tag structural changes.
func (s *Store) TagStats(ctx context.Context, minWeight int, includeHidden bool, category string) ([]model.TagStat, error) {
	if minWeight < 1 {
		minWeight = 1
	}

	cat := strings.TrimSpace(category)
	catKey := strings.ToLower(cat)
	curGen := s.tagStatsGen.Load()

	if catKey != "" {
		s.tagStatsMu.RLock()
		if s.tagStatsCachedGen == curGen {
			if entry, ok := s.tagStatsCatCache[catKey]; ok {
				s.tagStatsMu.RUnlock()
				if !entry.found || (!includeHidden && entry.categoryHidden) {
					return []model.TagStat{}, nil
				}
				return filterTagStats(entry.stats, minWeight, includeHidden), nil
			}
		}
		s.tagStatsMu.RUnlock()

		if err := ctx.Err(); err != nil {
			return nil, err
		}

		entry, err := s.tagStatsSF.Do(tagStatsSFKey{gen: curGen, category: catKey}, func() (tagStatsCacheEntry, error) {
			s.tagStatsMu.RLock()
			if s.tagStatsCachedGen == curGen {
				if cached, ok := s.tagStatsCatCache[catKey]; ok {
					s.tagStatsMu.RUnlock()
					return cached, nil
				}
			}
			s.tagStatsMu.RUnlock()

			qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
			defer cancel()

			var computed tagStatsCacheEntry
			err := s.withReadTx(qCtx, func(tx *sql.Tx) error {
				catTagID, catHidden, found, err := findTagIDAndHiddenTx(qCtx, tx, model.Tag{Namespace: "category", Text: cat}, nil)
				if err != nil {
					return err
				}
				if !found {
					return nil
				}
				computed.found = true
				computed.categoryHidden = catHidden

				var hasMissing int
				if err := tx.QueryRowContext(qCtx, `SELECT EXISTS(SELECT 1 FROM archives WHERE missing_since > 0)`).Scan(&hasMissing); err != nil {
					return err
				}

				query := `
					SELECT t.namespace, t.name, agg.weight, t.is_hidden
					FROM (
						SELECT at.tag_id, COUNT(*) AS weight
						FROM archive_tags cat_at
						JOIN archive_tags at ON at.archive_id = cat_at.archive_id AND at.source != 'suppressed'
						WHERE cat_at.tag_id = ? AND cat_at.source != 'suppressed'
						GROUP BY at.tag_id
					) agg
					JOIN tags t ON t.id = agg.tag_id
					ORDER BY agg.weight DESC, t.namespace ASC, t.name ASC
				`
				if hasMissing != 0 {
					query = `
						SELECT t.namespace, t.name, agg.weight, t.is_hidden
						FROM (
							SELECT at.tag_id, COUNT(*) AS weight
							FROM archive_tags cat_at
							JOIN archives a ON a.id = cat_at.archive_id AND a.missing_since = 0
							JOIN archive_tags at ON at.archive_id = a.id AND at.source != 'suppressed'
							WHERE cat_at.tag_id = ? AND cat_at.source != 'suppressed'
							GROUP BY at.tag_id
						) agg
						JOIN tags t ON t.id = agg.tag_id
						ORDER BY agg.weight DESC, t.namespace ASC, t.name ASC
					`
				}
				rows, err := tx.QueryContext(qCtx, query, catTagID)
				if err != nil {
					return err
				}
				defer rows.Close()

				stats := make([]model.TagStat, 0, 128)
				for rows.Next() {
					var st model.TagStat
					var hiddenInt int
					if err := rows.Scan(&st.Namespace, &st.Text, &st.Weight, &hiddenInt); err != nil {
						return err
					}
					st.Hidden = hiddenInt != 0
					stats = append(stats, st)
				}
				if err := rows.Err(); err != nil {
					return err
				}
				computed.stats = stats
				return nil
			})
			if err != nil {
				return tagStatsCacheEntry{}, err
			}

			if computed.found {
				s.tagStatsMu.Lock()
				if s.tagStatsGen.Load() == curGen {
					if s.tagStatsCachedGen != curGen {
						s.tagStatsCached = nil
						s.tagStatsCatCache = nil
						s.tagStatsCachedGen = curGen
					}
					if s.tagStatsCatCache == nil {
						s.tagStatsCatCache = make(map[string]tagStatsCacheEntry, 8)
					}
					if _, exists := s.tagStatsCatCache[catKey]; exists || len(s.tagStatsCatCache) < maxTagStatsCatCache {
						s.tagStatsCatCache[catKey] = computed
					}
				}
				s.tagStatsMu.Unlock()
			}
			return computed, nil
		})
		if err != nil {
			return nil, err
		}
		if !entry.found || (!includeHidden && entry.categoryHidden) {
			return []model.TagStat{}, nil
		}
		return filterTagStats(entry.stats, minWeight, includeHidden), nil
	}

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

	entry, err := s.tagStatsSF.Do(tagStatsSFKey{gen: curGen, category: ""}, func() (tagStatsCacheEntry, error) {
		s.tagStatsMu.RLock()
		if s.tagStatsCached != nil && s.tagStatsCachedGen == curGen {
			cached := s.tagStatsCached
			s.tagStatsMu.RUnlock()
			return tagStatsCacheEntry{stats: cached, found: true}, nil
		}
		s.tagStatsMu.RUnlock()

		qCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()

		var computed []model.TagStat
		err := s.withReadTx(qCtx, func(tx *sql.Tx) error {
			var hasMissing int
			if err := tx.QueryRowContext(qCtx, `SELECT EXISTS(SELECT 1 FROM archives WHERE missing_since > 0)`).Scan(&hasMissing); err != nil {
				return err
			}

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
			rows, err := tx.QueryContext(qCtx, query)
			if err != nil {
				return err
			}
			defer rows.Close()

			computed = make([]model.TagStat, 0, 128)
			for rows.Next() {
				var st model.TagStat
				var hiddenInt int
				if err := rows.Scan(&st.Namespace, &st.Text, &st.Weight, &hiddenInt); err != nil {
					return err
				}
				st.Hidden = hiddenInt != 0
				computed = append(computed, st)
			}
			return rows.Err()
		})
		if err != nil {
			return tagStatsCacheEntry{}, err
		}

		s.tagStatsMu.Lock()
		if s.tagStatsGen.Load() == curGen {
			if s.tagStatsCachedGen != curGen {
				s.tagStatsCatCache = nil
				s.tagStatsCachedGen = curGen
			}
			s.tagStatsCached = computed
		}
		s.tagStatsMu.Unlock()
		return tagStatsCacheEntry{stats: computed, found: true}, nil
	})
	if err != nil {
		return nil, err
	}

	return filterTagStats(entry.stats, minWeight, includeHidden), nil
}

func filterTagStats(all []model.TagStat, minWeight int, includeHidden bool) []model.TagStat {
	effectiveMin := max(minWeight, 1)
	// Binary search cutoff when minWeight > 1 since all is sorted by Weight DESC.
	cutoff := len(all)
	if effectiveMin > 1 {
		lo, hi := 0, len(all)
		for lo < hi {
			mid := (lo + hi) / 2
			if all[mid].Weight >= effectiveMin {
				lo = mid + 1
			} else {
				hi = mid
			}
		}
		cutoff = lo
	}
	initCap := cutoff
	if !includeHidden && initCap > 1024 {
		initCap = 1024
	}
	out := make([]model.TagStat, 0, initCap)
	for i := 0; i < cutoff; i++ {
		st := all[i]
		if !includeHidden && st.Hidden {
			continue
		}
		out = append(out, st)
	}
	return out
}

func loadTagsForArchives(ctx context.Context, q queryer, ids []int64, includeHidden bool) (map[int64][]model.Tag, map[int64][]model.Tag, error) {
	result := make(map[int64][]model.Tag, len(ids))
	var hiddenResult map[int64][]model.Tag
	if includeHidden {
		hiddenResult = make(map[int64][]model.Tag, len(ids))
	}
	if len(ids) == 0 {
		return result, hiddenResult, nil
	}
	hiddenPred := ""
	if !includeHidden {
		hiddenPred = " AND t.is_hidden = 0"
	}
	for start := 0; start < len(ids); start += sqlInChunkSize {
		chunk := ids[start:min(start+sqlInChunkSize, len(ids))]
		placeholders, args := int64InClause(chunk)
		rows, err := q.QueryContext(ctx, `
			SELECT at.archive_id, t.namespace, t.name, at.source, t.is_hidden
			FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id IN (`+placeholders+`) AND at.source != 'suppressed'`+hiddenPred+`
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
				if includeHidden {
					hiddenResult[aid] = append(hiddenResult[aid], tag)
				}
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
