package store

import (
	"strings"
	"unicode"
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
	Category          string
	Filter            string
	Start             int
	Limit             int // 0 uses Store.archivesPerPage; < 0 returns all
	SortBy            string
	Order             string // "asc" or "desc"
	NewOnly           bool
	FavoriteOnly      bool
	UntaggedOnly      bool
	HideCompleted     bool
	IncludeHiddenTags bool
	SkipTotalCount    bool
}

// SearchToken represents one parsed space-separated search term.
type SearchToken struct {
	Neg       bool
	Exact     bool
	Namespace string
	Text      string
	HasWild   bool
}

// ParseSearchTokens splits and parses a space-separated search filter.
// Half-width and full-width whitespace delimit AND terms outside double quotes;
// commas are treated as literal characters.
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
		if unicode.IsSpace(r) && !inQuotes {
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
		if model.IsValidTagNamespace(candNS) && candText != "" {
			if len(candText) >= 2 && strings.HasPrefix(candText, `"`) && strings.HasSuffix(candText, `"`) {
				candText = strings.TrimSpace(candText[1 : len(candText)-1])
				if !tok.Exact && strings.HasSuffix(candText, "$") {
					tok.Exact = true
					candText = strings.TrimSpace(candText[:len(candText)-1])
				}
				if candText == "" {
					return SearchToken{}, false
				}
			}
			tok.Namespace = strings.ToLower(candNS)
			s = candText
		}
	}
	tok.Text = strings.ToLower(s)
	tok.HasWild = strings.ContainsAny(tok.Text, "*?")
	return tok, tok.Text != ""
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

func buildSearchWhere(params SearchParams) (whereSQL string, args []any) {
	clauses := []string{"a.missing_since = 0"}

	filterStr := strings.TrimSpace(params.Filter)

	if cat := strings.ToLower(strings.TrimSpace(params.Category)); cat != "" {
		hiddenPred := ""
		aliasHiddenPred := ""
		if !params.IncludeHiddenTags {
			hiddenPred = ` AND t.is_hidden = 0`
			aliasHiddenPred = ` AND ct.is_hidden = 0`
		}
		clauses = append(clauses, `a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (
				SELECT t.id FROM tags t WHERE t.namespace = 'category' AND t.name_lower = ?`+hiddenPred+`
				UNION
				SELECT al.canonical_tag_id FROM tag_aliases al JOIN tags ct ON ct.id = al.canonical_tag_id WHERE al.alias_namespace = 'category' AND al.alias_name_lower = ?`+aliasHiddenPred+`
			  )
		)`)
		args = append(args, cat, cat)
	}

	if params.NewOnly {
		clauses = append(clauses, `a.is_new = 1`)
	}
	if params.FavoriteOnly {
		clauses = append(clauses, `a.favorited_at > 0`)
	}
	if params.UntaggedOnly {
		clauses = append(clauses, `NOT EXISTS (
			SELECT 1 FROM archive_tags at
			JOIN tags t ON t.id = at.tag_id
			WHERE at.archive_id = a.id
			  AND at.source != 'suppressed'
			  AND t.is_hidden = 0
			  AND t.namespace NOT IN ('date_added', 'source', 'artist', 'language')
		)`)
	}
	if params.HideCompleted {
		clauses = append(clauses, `NOT (a.page_count > 0 AND a.progress * 100 > a.page_count * 85)`)
	}

	tokens := ParseSearchTokens(filterStr)
	for _, tok := range tokens {
		cond, tokArgs := buildTokenCondition(tok, params.IncludeHiddenTags)
		if tok.Neg {
			clauses = append(clauses, "NOT ("+cond+")")
		} else {
			clauses = append(clauses, "("+cond+")")
		}
		args = append(args, tokArgs...)
	}

	return strings.Join(clauses, " AND "), args
}

const (
	tagDisplayLowerExpr   = `(CASE WHEN t.namespace <> '' THEN t.namespace || ':' || t.name_lower ELSE t.name_lower END)`
	aliasDisplayLowerExpr = `(CASE WHEN al.alias_namespace <> '' THEN al.alias_namespace || ':' || al.alias_name_lower ELSE al.alias_name_lower END)`
)

func buildTokenCondition(tok SearchToken, includeHiddenTags bool) (string, []any) {
	hiddenPred := ""
	aliasHiddenPred := ""
	if !includeHiddenTags {
		hiddenPred = ` AND t.is_hidden = 0`
		aliasHiddenPred = ` AND ct.is_hidden = 0`
	}

	if tok.Namespace == "is" && (tok.Text == "favorite" || tok.Text == "favorites" || tok.Text == "fav") {
		return `a.favorited_at > 0`, nil
	}

	if tok.Namespace != "" {
		if tok.Exact && !tok.HasWild {
			return `a.id IN (
				SELECT at.archive_id FROM archive_tags at
				WHERE at.source != 'suppressed'
				  AND at.tag_id IN (
					SELECT t.id FROM tags t WHERE t.namespace = ? AND t.name_lower = ?` + hiddenPred + `
					UNION
					SELECT al.canonical_tag_id FROM tag_aliases al JOIN tags ct ON ct.id = al.canonical_tag_id WHERE al.alias_namespace = ? AND al.alias_name_lower = ?` + aliasHiddenPred + `
				  )
			)`, []any{tok.Namespace, tok.Text, tok.Namespace, tok.Text}
		}
		likePat := "%" + wildcardToLike(tok.Text) + "%"
		if tok.HasWild {
			likePat = wildcardToLike(tok.Text)
		}
		return `a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (
				SELECT t.id FROM tags t WHERE t.namespace = ? AND t.name_lower LIKE ? ESCAPE '\'` + hiddenPred + `
				UNION
				SELECT al.canonical_tag_id FROM tag_aliases al JOIN tags ct ON ct.id = al.canonical_tag_id WHERE al.alias_namespace = ? AND al.alias_name_lower LIKE ? ESCAPE '\'` + aliasHiddenPred + `
			  )
		)`, []any{tok.Namespace, likePat, tok.Namespace, likePat}
	}

	if tok.Exact && !tok.HasWild {
		return `a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (
				SELECT t.id FROM tags t WHERE t.name_lower = ?` + hiddenPred + `
				UNION
				SELECT al.canonical_tag_id FROM tag_aliases al JOIN tags ct ON ct.id = al.canonical_tag_id WHERE al.alias_name_lower = ?` + aliasHiddenPred + `
			  )
		) OR lower(a.title) = ?`, []any{tok.Text, tok.Text, tok.Text}
	}

	if tok.HasWild {
		likePat := wildcardToLike(tok.Text)
		return `lower(a.title) LIKE ? ESCAPE '\' OR lower(a.summary) LIKE ? ESCAPE '\' OR a.id IN (
			SELECT at.archive_id FROM archive_tags at
			WHERE at.source != 'suppressed'
			  AND at.tag_id IN (
				SELECT t.id FROM tags t WHERE (t.name_lower LIKE ? ESCAPE '\' OR ` + tagDisplayLowerExpr + ` LIKE ? ESCAPE '\')` + hiddenPred + `
				UNION
				SELECT al.canonical_tag_id FROM tag_aliases al JOIN tags ct ON ct.id = al.canonical_tag_id WHERE (al.alias_name_lower LIKE ? ESCAPE '\' OR ` + aliasDisplayLowerExpr + ` LIKE ? ESCAPE '\')` + aliasHiddenPred + `
			  )
		)`, []any{likePat, likePat, likePat, likePat, likePat, likePat}
	}

	// FTS5 trigram index holds visible tags only; including hidden tags only needs to scan hidden tags.
	if utf8.RuneCountInString(tok.Text) >= 3 {
		if includeHiddenTags {
			return `(a.id IN (SELECT rowid FROM archives_fts WHERE archives_fts MATCH ?) OR a.id IN (
				SELECT at.archive_id FROM archive_tags at
				JOIN tags t ON t.id = at.tag_id
				WHERE at.source != 'suppressed'
				  AND t.is_hidden = 1
				  AND (instr(t.name_lower, ?) > 0 OR instr(` + tagDisplayLowerExpr + `, ?) > 0)
			) OR a.id IN (
				SELECT at.archive_id FROM archive_tags at
				WHERE at.source != 'suppressed'
				  AND at.tag_id IN (
					SELECT al.canonical_tag_id FROM tag_aliases al
					JOIN tags ct ON ct.id = al.canonical_tag_id
					WHERE ct.is_hidden = 1
					  AND (instr(al.alias_name_lower, ?) > 0 OR instr(` + aliasDisplayLowerExpr + `, ?) > 0)
				  )
			))`, []any{escapeFTSPhrase(tok.Text), tok.Text, tok.Text, tok.Text, tok.Text}
		}
		return `a.id IN (SELECT rowid FROM archives_fts WHERE archives_fts MATCH ?)`, []any{escapeFTSPhrase(tok.Text)}
	}

	// Short 1-2 character fallback using instr() (trigram requires >= 3 runes).
	return `instr(lower(a.title), ?) > 0 OR instr(lower(a.summary), ?) > 0 OR a.id IN (
		SELECT at.archive_id FROM archive_tags at
		WHERE at.source != 'suppressed'
		  AND at.tag_id IN (
			SELECT t.id FROM tags t WHERE (instr(t.name_lower, ?) > 0 OR instr(` + tagDisplayLowerExpr + `, ?) > 0)` + hiddenPred + `
			UNION
			SELECT al.canonical_tag_id FROM tag_aliases al JOIN tags ct ON ct.id = al.canonical_tag_id WHERE (instr(al.alias_name_lower, ?) > 0 OR instr(` + aliasDisplayLowerExpr + `, ?) > 0)` + aliasHiddenPred + `
		  )
	)`, []any{tok.Text, tok.Text, tok.Text, tok.Text, tok.Text, tok.Text}
}

func sortOrderSQL(sortBy, order string, includeHiddenTags bool) string {
	dir := "ASC"
	tieDir := "DESC"
	if strings.EqualFold(strings.TrimSpace(order), "desc") {
		dir = "DESC"
		tieDir = "ASC"
	}
	switch strings.ToLower(strings.TrimSpace(sortBy)) {
	case "date_added", "added_at":
		return "a.added_at " + dir + ", a.title_sort_key " + tieDir + ", a.id " + tieDir
	case "lastread", "last_read", "lastreadtime":
		return "a.last_read_at " + dir + ", a.title_sort_key " + tieDir + ", a.id " + tieDir
	case "pages", "pagecount":
		return "a.page_count " + dir + ", a.title_sort_key " + tieDir + ", a.id " + tieDir
	case "size":
		return "a.file_size " + dir + ", a.title_sort_key " + tieDir + ", a.id " + tieDir
	case "favorited", "favorited_at":
		return "a.favorited_at " + dir + ", a.title_sort_key " + tieDir + ", a.id " + tieDir
	case "artist":
		if !includeHiddenTags {
			return "a.artist_sort_key " + dir + ", a.title_sort_key " + dir + ", a.id " + dir
		}
		return "COALESCE((SELECT t.name_lower FROM archive_tags at JOIN tags t ON t.id = at.tag_id WHERE at.archive_id = a.id AND at.source <> 'suppressed' AND t.namespace = 'artist' ORDER BY t.name_lower ASC LIMIT 1), '') " + dir + ", a.title_sort_key " + tieDir + ", a.id " + tieDir
	default:
		return "a.title_sort_key " + dir + ", a.id " + dir
	}
}
