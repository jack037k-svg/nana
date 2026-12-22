package api

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"nana/internal/store"
)

type archiveListInput struct {
	Filter            string `query:"filter" doc:"Search expression: space-separated AND terms (half-width or full-width whitespace; wrap terms containing spaces in double quotes); prefix a term with - to negate; suffix a term with $ for exact match; use namespace:text for namespaced tags; bare terms match title, summary, and tags via full-text search. Commas are treated as literal characters." example:"artist:テスト作家 -fantasy" maxLength:"2000"`
	Category          string `query:"category" doc:"Category tag value to restrict to (matched as category:<value>)" maxLength:"200"`
	Offset            int    `query:"offset" doc:"Pagination offset (0-based)" default:"0" minimum:"0"`
	Limit             int    `query:"limit" doc:"Page size; 0 uses the server default" minimum:"0" maximum:"1000"`
	Sort              string `query:"sort" doc:"Sort field" enum:"title,dateAdded,lastRead,pageCount,size,favoritedAt,artist" default:"title"`
	Order             string `query:"order" doc:"Sort direction" enum:"asc,desc" default:"asc"`
	NewOnly           bool   `query:"newOnly" doc:"Only archives marked new"`
	FavoriteOnly      bool   `query:"favoriteOnly" doc:"Only favorited archives"`
	UntaggedOnly      bool   `query:"untaggedOnly" doc:"Only archives without visible tags"`
	HideCompleted     bool   `query:"hideCompleted" doc:"Exclude archives read to the last page"`
	IncludeHiddenTags bool   `query:"includeHiddenTags" doc:"Include globally hidden tags in search matching (categories and tag terms)"`
}

type archiveListOutput struct {
	Body struct {
		Items  []archiveDTO `json:"items" nullable:"false" doc:"Archives matching the criteria"`
		Total  int          `json:"total" doc:"Total number of archives matching the criteria"`
		Offset int          `json:"offset" doc:"Offset that was applied"`
		Limit  int          `json:"limit" doc:"Page size that was applied"`
	}
}

func sortInternal(public string) string {
	switch public {
	case "dateAdded":
		return "date_added"
	case "lastRead":
		return "lastread"
	case "pageCount":
		return "pages"
	case "size":
		return "size"
	case "favoritedAt":
		return "favorited"
	case "artist":
		return "artist"
	default:
		return "title"
	}
}

func (s *Server) listArchives(ctx context.Context, in *archiveListInput) (*archiveListOutput, error) {
	limit := in.Limit
	if limit == 0 {
		limit = s.store.ArchivesPerPage()
	}
	params := store.SearchParams{
		Category:          in.Category,
		Filter:            in.Filter,
		Start:             in.Offset,
		Limit:             limit,
		SortBy:            sortInternal(in.Sort),
		Order:             in.Order,
		NewOnly:           in.NewOnly,
		FavoriteOnly:      in.FavoriteOnly,
		UntaggedOnly:      in.UntaggedOnly,
		HideCompleted:     in.HideCompleted,
		IncludeHiddenTags: in.IncludeHiddenTags,
	}
	res, err := s.store.Search(ctx, params)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &archiveListOutput{}
	out.Body.Items = toArchiveDTOs(res.Data)
	out.Body.Total = res.RecordsFiltered
	out.Body.Offset = in.Offset
	out.Body.Limit = limit
	return out, nil
}

type archiveRandomInput struct {
	Category          string `query:"category" doc:"Category tag value to restrict to" maxLength:"200"`
	Filter            string `query:"filter" doc:"Search expression: space-separated AND terms (half-width or full-width whitespace; wrap terms containing spaces in double quotes); prefix a term with - to negate; suffix a term with $ for exact match; use namespace:text for namespaced tags; bare terms match title, summary, and tags via full-text search. Commas are treated as literal characters." maxLength:"2000"`
	Count             int    `query:"count" doc:"Number of random archives to return" default:"10" minimum:"1" maximum:"500"`
	NewOnly           bool   `query:"newOnly" doc:"Only archives marked new"`
	FavoriteOnly      bool   `query:"favoriteOnly" doc:"Only favorited archives"`
	UntaggedOnly      bool   `query:"untaggedOnly" doc:"Only archives without visible tags"`
	HideCompleted     bool   `query:"hideCompleted" doc:"Exclude archives read to the last page"`
	IncludeHiddenTags bool   `query:"includeHiddenTags" doc:"Include globally hidden tags in search matching (categories and tag terms)"`
}

type archiveRandomOutput struct {
	Body struct {
		Items []archiveDTO `json:"items" nullable:"false" doc:"Randomly selected archives"`
		Total int          `json:"total" doc:"Total number of archives matching the criteria"`
	}
}

func (s *Server) randomArchives(ctx context.Context, in *archiveRandomInput) (*archiveRandomOutput, error) {
	params := store.SearchParams{
		Category:          in.Category,
		Filter:            in.Filter,
		NewOnly:           in.NewOnly,
		FavoriteOnly:      in.FavoriteOnly,
		UntaggedOnly:      in.UntaggedOnly,
		HideCompleted:     in.HideCompleted,
		IncludeHiddenTags: in.IncludeHiddenTags,
	}
	res, err := s.store.SearchRandom(ctx, params, in.Count)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &archiveRandomOutput{}
	out.Body.Items = toArchiveDTOs(res.Data)
	out.Body.Total = res.RecordsTotal
	return out, nil
}

func (s *Server) registerSearch(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listArchives",
		Method:      http.MethodGet,
		Path:        "/archives",
		Summary:     "List and search archives",
		Tags:        []string{"Archives"},
		Description: "List and search archives with filtering, sorting, and offset-based pagination. The filter is a space-separated AND expression (half-width or full-width whitespace; wrap terms containing spaces in double quotes); prefix a term with - to negate and suffix it with $ for an exact match. Commas are treated as literal characters.",
	}, s.listArchives)

	huma.Register(api, huma.Operation{
		OperationID: "randomArchives",
		Method:      http.MethodGet,
		Path:        "/archives/random",
		Summary:     "Get random archives matching criteria",
		Tags:        []string{"Archives"},
		Description: "Return a random sample of archives matching the given filter criteria.",
	}, s.randomArchives)
}
