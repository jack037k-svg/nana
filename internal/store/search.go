package store

import (
	"context"
	"database/sql"
	"errors"
	"math/rand/v2"
	"sort"
	"strings"
	"unicode/utf8"

	"nana/internal/model"
)

const (
	// MaxSearchLimit caps per-request page size for Search queries.
	MaxSearchLimit = 1000
	// MaxRandomCount caps per-request item count for SearchRandom queries.
	MaxRandomCount = 500
)

// SearchParams defines query parameters for archive search.
type SearchParams struct {
	CategoryID     string
	Filter         string
	Start          int
	Limit          int // 0 uses Store.archivesPerPage; < 0 returns all
	SortBy         string
	Order          string // "asc" or "desc"
	NewOnly        bool
	UntaggedOnly   bool
	HideCompleted  bool
	GroupByTanks   bool
	SkipTotalCount bool
}

// SearchToken represents one parsed comma-separated LANraragi-style search term.
type SearchToken struct {
	Neg       bool
	Exact     bool
	Namespace string
	Text      string
	HasWild   bool
}

// ParseSearchTokens splits and parses a comma-separated search filter.
func ParseSearchTokens(raw string) []SearchToken {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var segments []string
	var cur strings.Builder
	inQuotes := false
	for _, r := range raw {
		if r == '"' {
			inQuotes = !inQuotes
			cur.WriteRune(r)
			continue
		}
		if r == ',' && !inQuotes {
			if s := strings.TrimSpace(cur.String()); s != "" {
				segments = append(segments, s)
			}
			cur.Reset()
			continue
		}
		cur.WriteRune(r)
	}
	if s := strings.TrimSpace(cur.String()); s != "" {
		segments = append(segments, s)
	}

	tokens := make([]SearchToken, 0, len(segments))
	for _, seg := range segments {
		tok, ok := parseSingleSearchToken(seg)
		if ok {
			tokens = append(tokens, tok)
		}
	}
	return tokens
}

func parseSingleSearchToken(seg string) (SearchToken, bool) {
	s := strings.TrimSpace(seg)
	if s == "" {
		return SearchToken{}, false
	}
	var tok SearchToken
	if strings.HasPrefix(s, "-") {
		tok.Neg = true
		s = strings.TrimSpace(s[1:])
	}
	if strings.HasSuffix(s, "$") {
		tok.Exact = true
		s = strings.TrimSpace(s[:len(s)-1])
	}
	if len(s) >= 2 && strings.HasPrefix(s, `"`) && strings.HasSuffix(s, `"`) {
		s = strings.TrimSpace(s[1 : len(s)-1])
	}
	// Handle trailing $ inside quotes too (e.g. "foo bar$")
	if !tok.Exact && strings.HasSuffix(s, "$") {
		tok.Exact = true
		s = strings.TrimSpace(s[:len(s)-1])
	}
	if s == "" {
		return SearchToken{}, false
	}

	if idx := strings.Index(s, ":"); idx > 0 {
		candNS := strings.TrimSpace(s[:idx])
		candText := strings.TrimSpace(s[idx+1:])
		if isSearchNamespace(candNS) && candText != "" {
			tok.Namespace = strings.ToLower(candNS)
			s = candText
		}
	}
	tok.Text = strings.ToLower(s)
	tok.HasWild = strings.ContainsAny(tok.Text, "*?")
	return tok, tok.Text != ""
}

func isSearchNamespace(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if i == 0 {
			if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_') {
				return false
			}
		} else {
			if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-') {
				return false
			}
		}
	}
	return true
}

func wildcardToLike(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 4)
	for _, r := range s {
		switch r {
		case '*':
			b.WriteByte('%')
		case '?':
			b.WriteByte('_')
		case '%', '_', '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

func escapeFTSPhrase(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
}

func (s *Store) buildSearchWhere(ctx context.Context, params SearchParams) (whereSQL string, args []any, empty bool, err error) {
	clauses := []string{"a.missing_since = 0"}

	filterStr := strings.TrimSpace(params.Filter)

	switch strings.TrimSpace(params.CategoryID) {
	case "":
		// No category filter.
	case "NEW_ONLY":
		params.NewOnly = true
	case "UNTAGGED_ONLY":
		params.UntaggedOnly = true
	default:
		var catSearch string
		err := s.reader.QueryRowContext(ctx, `SELECT search FROM categories WHERE id = ?`, params.CategoryID).Scan(&catSearch)
		if errors.Is(err, sql.ErrNoRows) {
			return "", nil, true, nil
		}
		if err != nil {
			return "", nil, false, err
		}
		catSearch = strings.TrimSpace(catSearch)
		if catSearch != "" {
			// Dynamic category: combine its search query with user filter.
			if filterStr != "" {
				filterStr = catSearch + ", " + filterStr
			} else {
				filterStr = catSearch
			}
		} else {
			clauses = append(clauses, `EXISTS (SELECT 1 FROM category_archives ca WHERE ca.category_id = ? AND ca.archive_id = a.id)`)
			args = append(args, params.CategoryID)
		}
	}

	if params.NewOnly {
		clauses = append(clauses, `a.is_new = 1`)
	}
	if params.UntaggedOnly {
		// Matches LANraragi untagged semantics: no tags outside basic metadata namespaces.
		clauses = append(clauses, `NOT EXISTS (
			SELECT 1 FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id = a.id
			  AND at.source != 'suppressed'
			  AND t.namespace NOT IN ('date_added', 'source', 'artist', 'language')
		)`)
	}
	if params.HideCompleted {
		clauses = append(clauses, `NOT (a.page_count > 0 AND a.progress * 100 > a.page_count * 85)`)
	}

	tokens := ParseSearchTokens(filterStr)
	for _, tok := range tokens {
		cond, tokArgs := buildTokenCondition(tok)
		if tok.Neg {
			clauses = append(clauses, "NOT ("+cond+")")
		} else {
			clauses = append(clauses, "("+cond+")")
		}
		args = append(args, tokArgs...)
	}

	return strings.Join(clauses, " AND "), args, false, nil
}

func buildTokenCondition(tok SearchToken) (string, []any) {
	if tok.Namespace != "" {
		if tok.Exact && !tok.HasWild {
			return `a.id IN (
				SELECT at.archive_id FROM archive_tags at
				WHERE at.source != 'suppressed'
				  AND at.tag_id = (SELECT t.id FROM tags t WHERE t.namespace = ? AND t.name_lower = ?)
			)`, []any{tok.Namespace, tok.Text}
		}
		likePat := "%" + wildcardToLike(tok.Text) + "%"
		if tok.HasWild {
			likePat = wildcardToLike(tok.Text)
		}
		return `a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (SELECT t.id FROM tags t WHERE t.namespace = ? AND t.name_lower LIKE ? ESCAPE '\')
		)`, []any{tok.Namespace, likePat}
	}

	// Unnamespaced token.
	if tok.Exact && !tok.HasWild {
		return `a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (SELECT t.id FROM tags t WHERE t.name_lower = ?)
		) OR lower(a.title) = ?`, []any{tok.Text, tok.Text}
	}

	if tok.HasWild {
		likePat := wildcardToLike(tok.Text)
		return `lower(a.title) LIKE ? ESCAPE '\' OR lower(a.summary) LIKE ? ESCAPE '\' OR a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (SELECT t.id FROM tags t WHERE t.name_lower LIKE ? ESCAPE '\' OR (t.namespace || ':' || t.name_lower) LIKE ? ESCAPE '\')
		)`, []any{likePat, likePat, likePat, likePat}
	}

	// Use FTS5 trigram index for 3+ character substrings (fast for both CJK and Latin).
	if utf8.RuneCountInString(tok.Text) >= 3 {
		return `a.id IN (SELECT rowid FROM archives_fts WHERE archives_fts MATCH ?)`, []any{escapeFTSPhrase(tok.Text)}
	}

	// Short 1-2 character fallback using instr() (trigram requires >= 3 runes).
	return `instr(lower(a.title), ?) > 0 OR instr(lower(a.summary), ?) > 0 OR a.id IN (
		SELECT at.archive_id FROM archive_tags at
		WHERE at.source != 'suppressed'
		  AND at.tag_id IN (SELECT t.id FROM tags t WHERE instr(t.name_lower, ?) > 0 OR instr(t.namespace || ':' || t.name_lower, ?) > 0)
	)`, []any{tok.Text, tok.Text, tok.Text, tok.Text}
}

func sortOrderSQL(sortBy, order string) (string, string) {
	dir := "ASC"
	if strings.EqualFold(strings.TrimSpace(order), "desc") {
		dir = "DESC"
	}
	switch strings.ToLower(strings.TrimSpace(sortBy)) {
	case "date_added", "added_at":
		return "a.added_at " + dir + ", a.title_sort_key ASC, a.id ASC", "date_added"
	case "lastread", "last_read", "lastreadtime":
		return "a.last_read_at " + dir + ", a.title_sort_key ASC, a.id ASC", "lastread"
	case "pages", "pagecount":
		return "a.page_count " + dir + ", a.title_sort_key ASC, a.id ASC", "pages"
	case "size":
		return "a.file_size " + dir + ", a.title_sort_key ASC, a.id ASC", "size"
	default:
		return "a.title_sort_key " + dir + ", a.id " + dir, "title"
	}
}

// Search executes archive search with optional Tankoubon grouping and pagination.
func (s *Store) Search(ctx context.Context, params SearchParams) (model.SearchResponse, error) {
	totalRecords := -1
	if !params.SkipTotalCount {
		if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives WHERE missing_since = 0`).Scan(&totalRecords); err != nil {
			return model.SearchResponse{}, err
		}
	}

	whereSQL, args, empty, err := s.buildSearchWhere(ctx, params)
	if err != nil {
		return model.SearchResponse{}, err
	}
	if empty {
		if totalRecords < 0 {
			totalRecords = 0
		}
		return model.SearchResponse{
			Data:            []model.Archive{},
			RecordsFiltered: 0,
			RecordsTotal:    totalRecords,
		}, nil
	}

	pageSize := params.Limit
	if pageSize == 0 {
		pageSize = s.archivesPerPage
	}
	if pageSize > MaxSearchLimit {
		pageSize = MaxSearchLimit
	}
	start := params.Start
	if start < 0 {
		start = 0
	}

	// Fast path when tank grouping is disabled or no tankoubons exist.
	useTanks := params.GroupByTanks
	if useTanks {
		var tankCount int
		if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM tankoubons`).Scan(&tankCount); err == nil && tankCount == 0 {
			useTanks = false
		}
	}

	if !useTanks {
		return s.searchFlat(ctx, whereSQL, args, totalRecords, params.SortBy, params.Order, start, pageSize)
	}
	return s.searchGroupedByTanks(ctx, whereSQL, args, totalRecords, params.SortBy, params.Order, start, pageSize)
}

func (s *Store) searchFlat(ctx context.Context, whereSQL string, args []any, totalRecords int, sortBy, order string, start, pageSize int) (model.SearchResponse, error) {
	filtered := totalRecords
	if filtered < 0 || whereSQL != "a.missing_since = 0" {
		if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&filtered); err != nil {
			return model.SearchResponse{}, err
		}
	}
	respTotal := totalRecords
	if respTotal < 0 {
		respTotal = 0
	}
	if filtered == 0 || (pageSize > 0 && start >= filtered) {
		return model.SearchResponse{
			Data:            []model.Archive{},
			RecordsFiltered: filtered,
			RecordsTotal:    respTotal,
		}, nil
	}

	orderSQL, _ := sortOrderSQL(sortBy, order)
	query := `
		SELECT a.id, a.public_id, a.relpath, a.fingerprint, a.file_size, a.file_mtime_ns,
		       a.title, a.summary, a.extension, a.page_count, a.progress, a.is_new,
		       a.last_read_at, a.added_at, a.thumb_page, a.thumb_hash, a.missing_since
		FROM archives a
		WHERE ` + whereSQL + `
		ORDER BY ` + orderSQL
	queryArgs := append([]any(nil), args...)
	if pageSize > 0 {
		query += ` LIMIT ? OFFSET ?`
		queryArgs = append(queryArgs, pageSize, start)
	}

	rows, err := s.reader.QueryContext(ctx, query, queryArgs...)
	if err != nil {
		return model.SearchResponse{}, err
	}
	defer rows.Close()

	capHint := pageSize
	if capHint < 16 {
		capHint = 16
	}
	if capHint > MaxSearchLimit {
		capHint = MaxSearchLimit
	}
	if filtered < capHint {
		capHint = filtered
	}
	recs := make([]ArchiveRecord, 0, capHint)
	ids := make([]int64, 0, cap(recs))
	for rows.Next() {
		var rec ArchiveRecord
		var isNewInt int
		if err := rows.Scan(
			&rec.InternalID, &rec.PublicID, &rec.RelPath, &rec.Fingerprint,
			&rec.FileSize, &rec.FileMtimeNs, &rec.Title, &rec.Summary,
			&rec.Extension, &rec.PageCount, &rec.Progress, &isNewInt,
			&rec.LastReadAt, &rec.AddedAt, &rec.ThumbPage, &rec.ThumbHash, &rec.MissingAt,
		); err != nil {
			return model.SearchResponse{}, err
		}
		rec.IsNew = isNewInt != 0
		recs = append(recs, rec)
		ids = append(ids, rec.InternalID)
	}
	if err := rows.Err(); err != nil {
		return model.SearchResponse{}, err
	}

	tagsMap, err := s.loadTagsForArchives(ctx, ids)
	if err != nil {
		return model.SearchResponse{}, err
	}
	tocMap, err := s.loadTocForArchives(ctx, ids)
	if err != nil {
		return model.SearchResponse{}, err
	}

	data := make([]model.Archive, 0, len(recs))
	for _, rec := range recs {
		data = append(data, rec.toModel(tagsMap[rec.InternalID], tocMap[rec.InternalID]))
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
func (s *Store) loadMatchedTankEntries(ctx context.Context, whereSQL string, args []any) ([]tankGroupEntry, map[string]tankMeta, int, error) {
	rows, err := s.reader.QueryContext(ctx, `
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
	defer rows.Close()

	seenArc := make(map[int64]struct{})
	tankIdx := make(map[string]int)
	var tankEntries []tankGroupEntry

	for rows.Next() {
		var tid string
		var aid, addedAt, lastReadAt, pageCount, fileSize, progress int64
		var isNewInt int
		if err := rows.Scan(&tid, &aid, &addedAt, &lastReadAt, &pageCount, &fileSize, &progress, &isNewInt); err != nil {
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
		return nil, nil, 0, err
	}
	if len(tankEntries) == 0 {
		return nil, nil, 0, nil
	}

	tanks := make(map[string]tankMeta, len(tankEntries))
	tmRows, err := s.reader.QueryContext(ctx, `SELECT id, name, summary, tags_raw FROM tankoubons`)
	if err != nil {
		return nil, nil, 0, err
	}
	for tmRows.Next() {
		var tm tankMeta
		if err := tmRows.Scan(&tm.id, &tm.name, &tm.summary, &tm.tagsRaw); err != nil {
			tmRows.Close()
			return nil, nil, 0, err
		}
		if _, needed := tankIdx[tm.id]; needed {
			tm.sortKey = model.NaturalSortKey(tm.name)
			tanks[tm.id] = tm
		}
	}
	if err := tmRows.Err(); err != nil {
		tmRows.Close()
		return nil, nil, 0, err
	}
	tmRows.Close()

	for i := range tankEntries {
		tankEntries[i].titleSortKey = tanks[tankEntries[i].tankID].sortKey
	}
	return tankEntries, tanks, len(seenArc), nil
}

func (s *Store) hydrateTankGroupEntries(ctx context.Context, entries []tankGroupEntry, tanks map[string]tankMeta) ([]model.Archive, error) {
	var arcIDs []int64
	for _, e := range entries {
		if !e.isTank {
			arcIDs = append(arcIDs, e.archiveID)
		}
	}

	recByID, err := s.loadArchivesByIDs(ctx, arcIDs)
	if err != nil {
		return nil, err
	}
	tagsMap, err := s.loadTagsForArchives(ctx, arcIDs)
	if err != nil {
		return nil, err
	}
	tocMap, err := s.loadTocForArchives(ctx, arcIDs)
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
	var cmp int
	switch sortField {
	case "date_added":
		cmp = cmpInt64(a.addedAt, b.addedAt)
	case "lastread":
		cmp = cmpInt64(a.lastReadAt, b.lastReadAt)
	case "pages":
		cmp = cmpInt64(a.pageCount, b.pageCount)
	case "size":
		cmp = cmpInt64(a.fileSize, b.fileSize)
	default:
		cmp = strings.Compare(a.titleSortKey, b.titleSortKey)
	}
	if desc {
		cmp = -cmp
	}
	if cmp != 0 {
		return cmp
	}
	if sortField != "title" {
		if c := strings.Compare(a.titleSortKey, b.titleSortKey); c != 0 {
			return c
		}
	}
	if !a.isTank && !b.isTank {
		c := cmpInt64(a.archiveID, b.archiveID)
		if sortField == "title" && desc {
			return -c
		}
		return c
	}
	if a.isTank != b.isTank {
		if a.isTank {
			return 1
		}
		return -1
	}
	return strings.Compare(a.tankID, b.tankID)
}

func (s *Store) searchGroupedByTanks(ctx context.Context, whereSQL string, args []any, totalRecords int, sortBy, order string, start, pageSize int) (model.SearchResponse, error) {
	tankEntries, tanks, matchedInTanks, err := s.loadMatchedTankEntries(ctx, whereSQL, args)
	if err != nil {
		return model.SearchResponse{}, err
	}

	totalMatched := totalRecords
	if totalMatched < 0 || whereSQL != "a.missing_since = 0" {
		if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&totalMatched); err != nil {
			return model.SearchResponse{}, err
		}
	}
	respTotal := totalRecords
	if respTotal < 0 {
		respTotal = 0
	}

	standaloneCount := totalMatched - matchedInTanks
	if standaloneCount < 0 {
		standaloneCount = 0
	}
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
	// Any standalone archive ranked >= (start + pageSize) among standalones cannot land in [0, start+pageSize)
	// of the merged result.
	var entries []tankGroupEntry
	if standaloneCount > 0 {
		q := `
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
			q += ` LIMIT ?`
			qArgs = append(qArgs, need)
			capHint = min(need, standaloneCount) + len(tankEntries)
		}
		entries = make([]tankGroupEntry, 0, capHint)

		rows, err := s.reader.QueryContext(ctx, q, qArgs...)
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

	sort.Slice(entries, func(i, j int) bool {
		return compareTankGroupEntries(entries[i], entries[j], sortField, desc) < 0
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

	data, err := s.hydrateTankGroupEntries(ctx, entries, tanks)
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

	whereSQL, args, empty, err := s.buildSearchWhere(ctx, params)
	if err != nil {
		return model.RandomResponse{}, err
	}
	if empty {
		return model.RandomResponse{
			Data:         []model.Archive{},
			RecordsTotal: 0,
		}, nil
	}

	useTanks := params.GroupByTanks
	if useTanks {
		var tankCount int
		if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM tankoubons`).Scan(&tankCount); err == nil && tankCount == 0 {
			useTanks = false
		}
	}

	if useTanks {
		tankEntries, tanks, matchedInTanks, err := s.loadMatchedTankEntries(ctx, whereSQL, args)
		if err != nil {
			return model.RandomResponse{}, err
		}
		var totalMatched int
		if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&totalMatched); err != nil {
			return model.RandomResponse{}, err
		}
		standaloneCount := totalMatched - matchedInTanks
		if standaloneCount < 0 {
			standaloneCount = 0
		}
		total := standaloneCount + len(tankEntries)
		if total == 0 {
			return model.RandomResponse{Data: []model.Archive{}, RecordsTotal: 0}, nil
		}

		// Floyd's algorithm: uniformly sample k distinct indices from [0, total) in O(k) time/space.
		k := count
		if total < k {
			k = total
		}
		if k > MaxRandomCount {
			k = MaxRandomCount
		}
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
			rows, err := s.reader.QueryContext(ctx, `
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

		items, err := s.hydrateTankGroupEntries(ctx, selected, tanks)
		if err != nil {
			return model.RandomResponse{}, err
		}
		return model.RandomResponse{
			Data:         items,
			RecordsTotal: total,
		}, nil
	}

	// Flat fast path: pick random IDs directly in SQLite and hydrate only `count` records.
	var total int
	if err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM archives a WHERE `+whereSQL, args...).Scan(&total); err != nil {
		return model.RandomResponse{}, err
	}
	if total == 0 {
		return model.RandomResponse{Data: []model.Archive{}, RecordsTotal: 0}, nil
	}

	qArgs := append(append([]any(nil), args...), count)
	rows, err := s.reader.QueryContext(ctx, `SELECT a.id FROM archives a WHERE `+whereSQL+` ORDER BY RANDOM() LIMIT ?`, qArgs...)
	if err != nil {
		return model.RandomResponse{}, err
	}
	capHint := count
	if total < capHint {
		capHint = total
	}
	if capHint > MaxRandomCount {
		capHint = MaxRandomCount
	}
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

	recByID, err := s.loadArchivesByIDs(ctx, ids)
	if err != nil {
		return model.RandomResponse{}, err
	}
	tagsMap, err := s.loadTagsForArchives(ctx, ids)
	if err != nil {
		return model.RandomResponse{}, err
	}
	tocMap, err := s.loadTocForArchives(ctx, ids)
	if err != nil {
		return model.RandomResponse{}, err
	}

	items := make([]model.Archive, 0, len(ids))
	for _, id := range ids {
		if rec, ok := recByID[id]; ok {
			items = append(items, rec.toModel(tagsMap[id], tocMap[id]))
		}
	}
	return model.RandomResponse{
		Data:         items,
		RecordsTotal: total,
	}, nil
}

func cmpInt64(a, b int64) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}
