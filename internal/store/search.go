package store

import (
	"context"
	"database/sql"

	"nana/internal/model"
)

// Search executes archive search with pagination.
func (s *Store) Search(ctx context.Context, params SearchParams) (model.SearchResponse, error) {
	var resp model.SearchResponse
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		totalRecords := -1
		if !params.SkipTotalCount {
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives WHERE missing_since = 0`).Scan(&totalRecords); err != nil {
				return err
			}
		}

		whereSQL, args, empty, err := buildSearchWhere(ctx, tx, params)
		if err != nil {
			return err
		}
		if empty {
			if totalRecords < 0 {
				totalRecords = 0
			}
			resp = model.SearchResponse{
				Data:            []model.Archive{},
				RecordsFiltered: 0,
				RecordsTotal:    totalRecords,
			}
			return nil
		}

		pageSize := params.Limit
		if pageSize == 0 {
			pageSize = s.archivesPerPage
		}
		if pageSize > MaxSearchLimit {
			pageSize = MaxSearchLimit
		}
		start := max(params.Start, 0)

		resp, err = searchFlat(ctx, tx, whereSQL, args, totalRecords, params.SortBy, params.Order, params.IncludeHiddenTags, start, pageSize)
		return err
	})
	return resp, err
}

func searchFlat(ctx context.Context, q queryer, whereSQL string, args []any, totalRecords int, sortBy, order string, includeHiddenTags bool, start, pageSize int) (model.SearchResponse, error) {
	filtered := totalRecords
	if filtered < 0 || whereSQL != "a.missing_since = 0" {
		if err := q.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&filtered); err != nil {
			return model.SearchResponse{}, err
		}
	}
	respTotal := max(totalRecords, 0)
	if filtered == 0 || (pageSize > 0 && start >= filtered) {
		return model.SearchResponse{
			Data:            []model.Archive{},
			RecordsFiltered: filtered,
			RecordsTotal:    respTotal,
		}, nil
	}

	orderSQL, _ := sortOrderSQL(sortBy, order, includeHiddenTags)
	query := `
		SELECT ` + archiveSelectColsAliased + `
		FROM archives a
		WHERE ` + whereSQL + `
		ORDER BY ` + orderSQL
	queryArgs := append([]any(nil), args...)
	if pageSize > 0 {
		query += ` LIMIT ? OFFSET ?`
		queryArgs = append(queryArgs, pageSize, start)
	}

	rows, err := q.QueryContext(ctx, query, queryArgs...)
	if err != nil {
		return model.SearchResponse{}, err
	}
	recs, err := scanArchiveRecords(rows)
	rows.Close()
	if err != nil {
		return model.SearchResponse{}, err
	}

	data, err := hydrateArchiveRecords(ctx, q, recs, false)
	if err != nil {
		return model.SearchResponse{}, err
	}
	return model.SearchResponse{
		Data:            data,
		RecordsFiltered: filtered,
		RecordsTotal:    respTotal,
	}, nil
}

// SearchRandom returns up to `count` random items matching the search criteria
// while hydrating only the selected `count` items instead of the entire library.
func (s *Store) SearchRandom(ctx context.Context, params SearchParams, count int) (model.RandomResponse, error) {
	if count <= 0 {
		count = 10
	}
	if count > MaxRandomCount {
		count = MaxRandomCount
	}

	var resp model.RandomResponse
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		whereSQL, args, empty, err := buildSearchWhere(ctx, tx, params)
		if err != nil {
			return err
		}
		if empty {
			resp = model.RandomResponse{Data: []model.Archive{}, RecordsTotal: 0}
			return nil
		}

		resp, err = searchRandomFlat(ctx, tx, whereSQL, args, count)
		return err
	})
	return resp, err
}

func searchRandomFlat(ctx context.Context, q queryer, whereSQL string, args []any, count int) (model.RandomResponse, error) {
	var total int
	if err := q.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return model.RandomResponse{}, err
	}
	if total == 0 {
		return model.RandomResponse{Data: []model.Archive{}, RecordsTotal: 0}, nil
	}

	qArgs := append(append([]any(nil), args...), count)
	rows, err := q.QueryContext(ctx, `SELECT a.id FROM archives a WHERE `+whereSQL+` ORDER BY RANDOM() LIMIT ?`, qArgs...)
	if err != nil {
		return model.RandomResponse{}, err
	}
	ids := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return model.RandomResponse{}, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return model.RandomResponse{}, err
	}
	rows.Close()

	recByID, err := loadArchivesByIDs(ctx, q, ids)
	if err != nil {
		return model.RandomResponse{}, err
	}
	orderedRecs := make([]ArchiveRecord, 0, len(ids))
	for _, id := range ids {
		if rec, ok := recByID[id]; ok {
			orderedRecs = append(orderedRecs, rec)
		}
	}
	items, err := hydrateArchiveRecords(ctx, q, orderedRecs, false)
	if err != nil {
		return model.RandomResponse{}, err
	}
	return model.RandomResponse{
		Data:         items,
		RecordsTotal: total,
	}, nil
}
