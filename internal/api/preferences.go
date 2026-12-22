package api

import (
	"context"
	"net/http"

	"github.com/danielgtaylor/huma/v2"

	"nana/internal/library"
)

type homeShelfDTO struct {
	ID            string `json:"id" doc:"Unique shelf identifier" minLength:"1" maxLength:"64"`
	Type          string `json:"type" doc:"Shelf type" enum:"continue,random_artists,query"`
	Visible       bool   `json:"visible" doc:"Whether the shelf is shown on the home screen"`
	Title         string `json:"title,omitempty" doc:"Optional custom shelf title; auto-generated when empty" maxLength:"120"`
	Category      string `json:"category,omitempty" doc:"Category tag filter (query shelves only)" maxLength:"200"`
	Filter        string `json:"filter,omitempty" doc:"Search/tag query expression (query shelves only)" maxLength:"2000"`
	NewOnly       bool   `json:"newOnly,omitempty" doc:"Restrict to archives marked new (query shelves only)"`
	FavoriteOnly  bool   `json:"favoriteOnly,omitempty" doc:"Restrict to favorited archives (query shelves only)"`
	HideCompleted bool   `json:"hideCompleted,omitempty" doc:"Exclude completed archives (query shelves only)"`
	UntaggedOnly  bool   `json:"untaggedOnly,omitempty" doc:"Restrict to archives without visible tags (query shelves only)"`
	Sort          string `json:"sort,omitempty" doc:"Sort field (query shelves only)" enum:"random,dateAdded,lastRead,favoritedAt,title,pageCount,artist" maxLength:"32"`
	Order         string `json:"order,omitempty" doc:"Sort direction (query shelves only)" enum:"asc,desc" maxLength:"8"`
	Limit         int    `json:"limit,omitempty" doc:"Maximum items displayed in the shelf (1-24)" minimum:"0" maximum:"24"`
	RowCount      int    `json:"rowCount,omitempty" doc:"Number of random artist rows (random_artists shelves only, 1-5)" minimum:"0" maximum:"5"`
}

type homePreferencesDTO struct {
	Version      int            `json:"version" doc:"Schema version"`
	Customized   bool           `json:"customized" doc:"True once preferences have been explicitly saved"`
	ShowAllBooks bool           `json:"showAllBooks" doc:"Whether the full archive grid is rendered below shelves on the home screen"`
	Shelves      []homeShelfDTO `json:"shelves" nullable:"false" doc:"Ordered list of home shelves"`
}

func toHomeShelfDTOs(in []library.HomeShelf) []homeShelfDTO {
	out := make([]homeShelfDTO, len(in))
	for i, s := range in {
		out[i] = homeShelfDTO{
			ID:            s.ID,
			Type:          s.Type,
			Visible:       s.Visible,
			Title:         s.Title,
			Category:      s.Category,
			Filter:        s.Filter,
			NewOnly:       s.NewOnly,
			FavoriteOnly:  s.FavoriteOnly,
			HideCompleted: s.HideCompleted,
			UntaggedOnly:  s.UntaggedOnly,
			Sort:          s.Sort,
			Order:         s.Order,
			Limit:         s.Limit,
			RowCount:      s.RowCount,
		}
	}
	return out
}

func toLibraryHomeShelves(in []homeShelfDTO) []library.HomeShelf {
	out := make([]library.HomeShelf, len(in))
	for i, s := range in {
		out[i] = library.HomeShelf{
			ID:            s.ID,
			Type:          s.Type,
			Visible:       s.Visible,
			Title:         s.Title,
			Category:      s.Category,
			Filter:        s.Filter,
			NewOnly:       s.NewOnly,
			FavoriteOnly:  s.FavoriteOnly,
			HideCompleted: s.HideCompleted,
			UntaggedOnly:  s.UntaggedOnly,
			Sort:          s.Sort,
			Order:         s.Order,
			Limit:         s.Limit,
			RowCount:      s.RowCount,
		}
	}
	return out
}

func toHomePreferencesDTO(p library.HomePreferences) homePreferencesDTO {
	return homePreferencesDTO{
		Version:      p.Version,
		Customized:   p.Customized,
		ShowAllBooks: p.ShowAllBooks,
		Shelves:      toHomeShelfDTOs(p.Shelves),
	}
}

type getHomePreferencesOutput struct {
	Body homePreferencesDTO
}

func (s *Server) getHomePreferences(ctx context.Context, in *struct{}) (*getHomePreferencesOutput, error) {
	prefs, err := s.lib.GetHomePreferences(ctx)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return &getHomePreferencesOutput{Body: toHomePreferencesDTO(prefs)}, nil
}

type updateHomePreferencesInput struct {
	Body struct {
		ShowAllBooks bool           `json:"showAllBooks" doc:"Whether the full archive grid is rendered below shelves on the home screen"`
		Shelves      []homeShelfDTO `json:"shelves" doc:"Ordered list of home shelves (maximum 30)" maxItems:"30"`
	}
}

type updateHomePreferencesOutput struct {
	Body homePreferencesDTO
}

func (s *Server) updateHomePreferences(ctx context.Context, in *updateHomePreferencesInput) (*updateHomePreferencesOutput, error) {
	prefs, err := s.lib.UpdateHomePreferences(ctx, in.Body.ShowAllBooks, toLibraryHomeShelves(in.Body.Shelves))
	if err != nil {
		return nil, storeProblem(err, "")
	}
	return &updateHomePreferencesOutput{Body: toHomePreferencesDTO(prefs)}, nil
}

func (s *Server) registerPreferences(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "getHomePreferences",
		Method:      http.MethodGet,
		Path:        "/preferences/home",
		Summary:     "Get synchronized home screen layout preferences",
		Tags:        []string{"System"},
		Description: "Return the server-synced home shelf layout and All Books visibility setting. Returns default configuration with customized=false until saved.",
	}, s.getHomePreferences)

	huma.Register(api, huma.Operation{
		OperationID:  "updateHomePreferences",
		Method:       http.MethodPut,
		Path:         "/preferences/home",
		Summary:      "Save synchronized home screen layout preferences",
		Tags:         []string{"System"},
		Description:  "Validate and persist the server-synced home shelf layout and All Books visibility setting in app_settings.",
		MaxBodyBytes: 256 << 10,
	}, s.updateHomePreferences)
}
