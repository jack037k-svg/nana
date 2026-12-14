package store

import (
	"cmp"
	"context"
	"database/sql"
	"math/rand/v2"
	"slices"
	"strings"

	"nana/internal/model"
)

func hasTankoubons(ctx context.Context, q queryer) bool {
	var tankCount int
	return q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM tankoubons)`).Scan(&tankCount) == nil && tankCount != 0
}

// Search executes archive search with optional Tankoubon grouping and pagination.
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

		useTanks := params.GroupByTanks && hasTankoubons(ctx, tx)
		if !useTanks {
			resp, err = searchFlat(ctx, tx, whereSQL, args, totalRecords, params.SortBy, params.Order, start, pageSize)
			return err
		}
		resp, err = searchGroupedByTanks(ctx, tx, whereSQL, args, totalRecords, params.SortBy, params.Order, start, pageSize)
		return err
	})
	return resp, err
}

func searchFlat(ctx context.Context, q queryer, whereSQL string, args []any, totalRecords int, sortBy, order string, start, pageSize int) (model.SearchResponse, error) {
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

	orderSQL, _ := sortOrderSQL(sortBy, order)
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
	capHint := min(max(pageSize, 16), MaxSearchLimit, filtered)
	recs, err := scanArchiveRecords(rows, capHint)
	rows.Close()
	if err != nil {
		return model.SearchResponse{}, err
	}

	data, err := hydrateArchiveRecords(ctx, q, recs)
	if err != nil {
		return model.SearchResponse{}, err
	}
	return model.SearchResponse{
		Data:            data,
		RecordsFiltered: filtered,
		RecordsTotal:    respTotal,
	}, nil
}

type tankGroupEntry struct {
	isTank       bool
	archiveID    int64
	tankID       string
	titleSortKey string
	addedAt      int64
	lastReadAt   int64
	pageCount    int64
	fileSize     int64
	progress     int64
	isNew        bool
}

type tankMeta struct {
	id      string
	name    string
	summary string
	tagsRaw string
	sortKey string
}

// loadMatchedTankEntries aggregates only archives belonging to a tankoubon that match whereSQL,
// returning the grouped tank entries, tank metadata, and the distinct count of matched tank member archives.
func loadMatchedTankEntries(ctx context.Context, q queryer, whereSQL string, args []any) ([]tankGroupEntry, map[string]tankMeta, int, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT ta.tankoubon_id, ta.archive_id, a.added_at, a.last_read_at,
		       a.page_count, a.file_size, a.progress, a.is_new
		FROM tankoubon_archives ta
		JOIN archives a ON a.id = ta.archive_id
		WHERE `+whereSQL+`
		ORDER BY ta.position ASC, ta.tankoubon_id ASC
	`, args...)
	if err != nil {
		return nil, nil, 0, err
	}

	seenArc := make(map[int64]struct{})
	tankIdx := make(map[string]int)
	var tankEntries []tankGroupEntry
	var tankIDs []string

	for rows.Next() {
		var tid string
		var aid, addedAt, lastReadAt, pageCount, fileSize, progress int64
		var isNewInt int
		if err := rows.Scan(&tid, &aid, &addedAt, &lastReadAt, &pageCount, &fileSize, &progress, &isNewInt); err != nil {
			rows.Close()
			return nil, nil, 0, err
		}
		// Match existing precedence: if an archive belongs to multiple tanks, first by position wins.
		if _, dup := seenArc[aid]; dup {
			continue
		}
		seenArc[aid] = struct{}{}
		isNew := isNewInt != 0
		if idx, seen := tankIdx[tid]; seen {
			e := &tankEntries[idx]
			e.pageCount += pageCount
			e.fileSize += fileSize
			e.progress += progress
			if addedAt > e.addedAt {
				e.addedAt = addedAt
			}
			if lastReadAt > e.lastReadAt {
				e.lastReadAt = lastReadAt
			}
			if isNew {
				e.isNew = true
			}
		} else {
			tankIdx[tid] = len(tankEntries)
			tankIDs = append(tankIDs, tid)
			tankEntries = append(tankEntries, tankGroupEntry{
				isTank:     true,
				tankID:     tid,
				addedAt:    addedAt,
				lastReadAt: lastReadAt,
				pageCount:  pageCount,
				fileSize:   fileSize,
				progress:   progress,
				isNew:      isNew,
			})
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, nil, 0, err
	}
	rows.Close()
	if len(tankEntries) == 0 {
		return nil, nil, 0, nil
	}

	tanks := make(map[string]tankMeta, len(tankEntries))
	for start := 0; start < len(tankIDs); start += sqlInChunkSize {
		chunk := tankIDs[start:min(start+sqlInChunkSize, len(tankIDs))]
		ph, phArgs := stringInClause(chunk)
		tmRows, err := q.QueryContext(ctx, `SELECT id, name, summary, tags_raw FROM tankoubons WHERE id IN (`+ph+`)`, phArgs...)
		if err != nil {
			return nil, nil, 0, err
		}
		for tmRows.Next() {
			var tm tankMeta
			if err := tmRows.Scan(&tm.id, &tm.name, &tm.summary, &tm.tagsRaw); err != nil {
				tmRows.Close()
				return nil, nil, 0, err
			}
			tm.sortKey = model.NaturalSortKey(tm.name)
			tanks[tm.id] = tm
		}
		if err := tmRows.Err(); err != nil {
			tmRows.Close()
			return nil, nil, 0, err
		}
		tmRows.Close()
	}

	for i := range tankEntries {
		tankEntries[i].titleSortKey = tanks[tankEntries[i].tankID].sortKey
	}
	return tankEntries, tanks, len(seenArc), nil
}

func hydrateTankGroupEntries(ctx context.Context, q queryer, entries []tankGroupEntry, tanks map[string]tankMeta) ([]model.Archive, error) {
	var arcIDs []int64
	for _, e := range entries {
		if !e.isTank {
			arcIDs = append(arcIDs, e.archiveID)
		}
	}

	recByID, err := loadArchivesByIDs(ctx, q, arcIDs)
	if err != nil {
		return nil, err
	}
	tagsMap, err := loadTagsForArchives(ctx, q, arcIDs)
	if err != nil {
		return nil, err
	}
	tocMap, err := loadTocForArchives(ctx, q, arcIDs)
	if err != nil {
		return nil, err
	}

	data := make([]model.Archive, 0, len(entries))
	for _, e := range entries {
		if e.isTank {
			tm := tanks[e.tankID]
			tags := model.ParseTags(tm.tagsRaw)
			data = append(data, model.Archive{
				ID:           tm.id,
				IsTankoubon:  true,
				Title:        tm.name,
				Filename:     "",
				TagsRaw:      model.FormatTagsRaw(tags),
				Tags:         tags,
				Summary:      tm.summary,
				IsNew:        e.isNew,
				Extension:    "",
				Progress:     e.progress,
				PageCount:    e.pageCount,
				LastReadTime: e.lastReadAt,
				Size:         e.fileSize,
				Toc:          []model.TocEntry{},
			})
			continue
		}
		if rec, ok := recByID[e.archiveID]; ok {
			data = append(data, rec.toModel(tagsMap[rec.InternalID], tocMap[rec.InternalID]))
		}
	}
	return data, nil
}

// compareTankGroupEntries defines the exact same total order as sortOrderSQL so
// top-N standalone rows fetched via SQLite partial sort indexes merge identically
// with aggregated tankoubon entries.
func compareTankGroupEntries(a, b tankGroupEntry, sortField string, desc bool) int {
	var c int
	switch sortField {
	case "date_added":
		c = cmp.Compare(a.addedAt, b.addedAt)
	case "lastread":
		c = cmp.Compare(a.lastReadAt, b.lastReadAt)
	case "pages":
		c = cmp.Compare(a.pageCount, b.pageCount)
	case "size":
		c = cmp.Compare(a.fileSize, b.fileSize)
	default:
		c = cmp.Compare(a.titleSortKey, b.titleSortKey)
	}
	if desc {
		c = -c
	}
	if c != 0 {
		return c
	}
	if sortField != "title" {
		if tc := cmp.Compare(a.titleSortKey, b.titleSortKey); tc != 0 {
			return tc
		}
	}
	if !a.isTank && !b.isTank {
		ic := cmp.Compare(a.archiveID, b.archiveID)
		if sortField == "title" && desc {
			return -ic
		}
		return ic
	}
	if a.isTank != b.isTank {
		if a.isTank {
			return 1
		}
		return -1
	}
	return cmp.Compare(a.tankID, b.tankID)
}

func searchGroupedByTanks(ctx context.Context, q queryer, whereSQL string, args []any, totalRecords int, sortBy, order string, start, pageSize int) (model.SearchResponse, error) {
	tankEntries, tanks, matchedInTanks, err := loadMatchedTankEntries(ctx, q, whereSQL, args)
	if err != nil {
		return model.SearchResponse{}, err
	}

	totalMatched := totalRecords
	if totalMatched < 0 || whereSQL != "a.missing_since = 0" {
		if err := q.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&totalMatched); err != nil {
			return model.SearchResponse{}, err
		}
	}
	respTotal := max(totalRecords, 0)
	standaloneCount := max(totalMatched-matchedInTanks, 0)
	filtered := standaloneCount + len(tankEntries)
	if filtered == 0 || (pageSize > 0 && start >= filtered) {
		return model.SearchResponse{
			Data:            []model.Archive{},
			RecordsFiltered: filtered,
			RecordsTotal:    respTotal,
		}, nil
	}

	orderSQL, sortField := sortOrderSQL(sortBy, order)
	desc := strings.EqualFold(strings.TrimSpace(order), "desc")

	// Fetch only the top (start + pageSize) standalone archives using SQLite's partial sort index.
	var entries []tankGroupEntry
	if standaloneCount > 0 {
		sqlQuery := `
			SELECT a.id, a.title_sort_key, a.added_at, a.last_read_at,
			       a.page_count, a.file_size, a.progress, a.is_new
			FROM archives a
			WHERE ` + whereSQL + `
			  AND NOT EXISTS (SELECT 1 FROM tankoubon_archives ta WHERE ta.archive_id = a.id)
			ORDER BY ` + orderSQL
		qArgs := append([]any(nil), args...)
		capHint := standaloneCount + len(tankEntries)
		if pageSize > 0 {
			need := start + pageSize
			sqlQuery += ` LIMIT ?`
			qArgs = append(qArgs, need)
			capHint = min(need, standaloneCount) + len(tankEntries)
		}
		entries = make([]tankGroupEntry, 0, capHint)

		rows, err := q.QueryContext(ctx, sqlQuery, qArgs...)
		if err != nil {
			return model.SearchResponse{}, err
		}
		for rows.Next() {
			var e tankGroupEntry
			var isNewInt int
			if err := rows.Scan(&e.archiveID, &e.titleSortKey, &e.addedAt, &e.lastReadAt, &e.pageCount, &e.fileSize, &e.progress, &isNewInt); err != nil {
				rows.Close()
				return model.SearchResponse{}, err
			}
			e.isNew = isNewInt != 0
			entries = append(entries, e)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return model.SearchResponse{}, err
		}
		rows.Close()
	}

	entries = append(entries, tankEntries...)
	slices.SortFunc(entries, func(a, b tankGroupEntry) int {
		return compareTankGroupEntries(a, b, sortField, desc)
	})

	if pageSize > 0 {
		if start >= len(entries) {
			return model.SearchResponse{
				Data:            []model.Archive{},
				RecordsFiltered: filtered,
				RecordsTotal:    respTotal,
			}, nil
		}
		entries = entries[start:min(start+pageSize, len(entries))]
	}

	data, err := hydrateTankGroupEntries(ctx, q, entries, tanks)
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

		if params.GroupByTanks && hasTankoubons(ctx, tx) {
			resp, err = searchRandomGrouped(ctx, tx, whereSQL, args, count)
			return err
		}
		resp, err = searchRandomFlat(ctx, tx, whereSQL, args, count)
		return err
	})
	return resp, err
}

func searchRandomGrouped(ctx context.Context, q queryer, whereSQL string, args []any, count int) (model.RandomResponse, error) {
	tankEntries, tanks, matchedInTanks, err := loadMatchedTankEntries(ctx, q, whereSQL, args)
	if err != nil {
		return model.RandomResponse{}, err
	}
	var totalMatched int
	if err := q.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&totalMatched); err != nil {
		return model.RandomResponse{}, err
	}
	standaloneCount := max(totalMatched-matchedInTanks, 0)
	total := standaloneCount + len(tankEntries)
	if total == 0 {
		return model.RandomResponse{Data: []model.Archive{}, RecordsTotal: 0}, nil
	}

	// Floyd's algorithm: uniformly sample k distinct indices from [0, total) in O(k) time/space.
	k := min(count, total, MaxRandomCount)
	picked := make(map[int]struct{}, k)
	for j := total - k; j < total; j++ {
		t := rand.IntN(j + 1)
		if _, exists := picked[t]; exists {
			picked[j] = struct{}{}
		} else {
			picked[t] = struct{}{}
		}
	}

	selected := make([]tankGroupEntry, 0, k)
	kStandalone := 0
	for idx := range picked {
		if idx < len(tankEntries) {
			selected = append(selected, tankEntries[idx])
		} else {
			kStandalone++
		}
	}

	if kStandalone > 0 {
		qArgs := append(append([]any(nil), args...), kStandalone)
		rows, err := q.QueryContext(ctx, `
			SELECT a.id FROM archives a
			WHERE `+whereSQL+`
			  AND NOT EXISTS (SELECT 1 FROM tankoubon_archives ta WHERE ta.archive_id = a.id)
			ORDER BY RANDOM() LIMIT ?
		`, qArgs...)
		if err != nil {
			return model.RandomResponse{}, err
		}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return model.RandomResponse{}, err
			}
			selected = append(selected, tankGroupEntry{isTank: false, archiveID: id})
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return model.RandomResponse{}, err
		}
		rows.Close()
	}

	if len(selected) > 1 {
		rand.Shuffle(len(selected), func(i, j int) {
			selected[i], selected[j] = selected[j], selected[i]
		})
	}

	items, err := hydrateTankGroupEntries(ctx, q, selected, tanks)
	if err != nil {
		return model.RandomResponse{}, err
	}
	return model.RandomResponse{
		Data:         items,
		RecordsTotal: total,
	}, nil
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
	capHint := min(count, total, MaxRandomCount)
	ids := make([]int64, 0, capHint)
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
	items, err := hydrateArchiveRecords(ctx, q, orderedRecs)
	if err != nil {
		return model.RandomResponse{}, err
	}
	return model.RandomResponse{
		Data:         items,
		RecordsTotal: total,
	}, nil
}
