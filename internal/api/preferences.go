package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"
)

const (
	homeLayoutSettingKey = "home_layout_v1"
	homeLayoutVersion    = 1
	maxHomeShelves       = 30
	defaultShelfLimit    = 12
	defaultArtistRows    = 3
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
	Sort          string `json:"sort,omitempty" doc:"Sort field (query shelves only): random, dateAdded, lastRead, favoritedAt, title, pageCount, artist" maxLength:"32"`
	Order         string `json:"order,omitempty" doc:"Sort direction (query shelves only): asc or desc" maxLength:"8"`
	Limit         int    `json:"limit,omitempty" doc:"Maximum items displayed in the shelf (1-24)" minimum:"0" maximum:"24"`
	RowCount      int    `json:"rowCount,omitempty" doc:"Number of random artist rows (random_artists shelves only, 1-5)" minimum:"0" maximum:"5"`
}

type homePreferencesDTO struct {
	Version      int            `json:"version" doc:"Schema version"`
	Customized   bool           `json:"customized" doc:"True once preferences have been explicitly saved"`
	ShowAllBooks bool           `json:"showAllBooks" doc:"Whether the full archive grid is rendered below shelves on the home screen"`
	Shelves      []homeShelfDTO `json:"shelves" doc:"Ordered list of home shelves"`
}

type persistedHomePreferences struct {
	Version      int            `json:"version"`
	ShowAllBooks bool           `json:"showAllBooks"`
	Shelves      []homeShelfDTO `json:"shelves"`
}

var validHomeShelfSorts = map[string]bool{
	"random":      true,
	"dateAdded":   true,
	"lastRead":    true,
	"favoritedAt": true,
	"title":       true,
	"pageCount":   true,
	"artist":      true,
}

func defaultHomePreferences() homePreferencesDTO {
	return homePreferencesDTO{
		Version:      homeLayoutVersion,
		Customized:   false,
		ShowAllBooks: true,
		Shelves: []homeShelfDTO{
			{ID: "continue", Type: "continue", Visible: true, Limit: defaultShelfLimit},
			{ID: "random", Type: "query", Visible: true, Sort: "random", Order: "desc", Limit: defaultShelfLimit},
			{ID: "new", Type: "query", Visible: true, Sort: "dateAdded", Order: "desc", Limit: defaultShelfLimit},
			{ID: "random-artists", Type: "random_artists", Visible: true, RowCount: defaultArtistRows, Limit: defaultShelfLimit},
		},
	}
}

func clampRange(v, minVal, maxVal, fallback int) int {
	if v <= 0 {
		return fallback
	}
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}

func normalizeHomeShelf(in homeShelfDTO, strict bool) (homeShelfDTO, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" {
		return homeShelfDTO{}, validationProblem("shelf id is required")
	}
	if len(id) > 64 {
		return homeShelfDTO{}, validationProblem("shelf id is too long")
	}
	title := strings.TrimSpace(in.Title)
	limit := clampRange(in.Limit, 1, 24, defaultShelfLimit)

	switch in.Type {
	case "continue":
		return homeShelfDTO{
			ID:      id,
			Type:    "continue",
			Visible: in.Visible,
			Title:   title,
			Limit:   limit,
		}, nil
	case "random_artists":
		return homeShelfDTO{
			ID:       id,
			Type:     "random_artists",
			Visible:  in.Visible,
			Title:    title,
			RowCount: clampRange(in.RowCount, 1, 5, defaultArtistRows),
			Limit:    limit,
		}, nil
	case "query":
		sort := strings.TrimSpace(in.Sort)
		if sort == "" {
			sort = "dateAdded"
		} else if !validHomeShelfSorts[sort] {
			if strict {
				return homeShelfDTO{}, validationProblem(fmt.Sprintf("invalid shelf sort %q", sort))
			}
			sort = "dateAdded"
		}
		order := strings.TrimSpace(in.Order)
		if order == "" {
			order = "desc"
		} else if order != "asc" && order != "desc" {
			if strict {
				return homeShelfDTO{}, validationProblem(fmt.Sprintf("invalid shelf order %q", order))
			}
			order = "desc"
		}
		return homeShelfDTO{
			ID:            id,
			Type:          "query",
			Visible:       in.Visible,
			Title:         title,
			Category:      strings.TrimSpace(in.Category),
			Filter:        strings.TrimSpace(in.Filter),
			NewOnly:       in.NewOnly,
			FavoriteOnly:  in.FavoriteOnly,
			HideCompleted: in.HideCompleted,
			UntaggedOnly:  in.UntaggedOnly,
			Sort:          sort,
			Order:         order,
			Limit:         limit,
		}, nil
	default:
		return homeShelfDTO{}, validationProblem(fmt.Sprintf("invalid shelf type %q", in.Type))
	}
}

type getHomePreferencesOutput struct {
	Body homePreferencesDTO
}

func (s *Server) getHomePreferences(ctx context.Context, in *struct{}) (*getHomePreferencesOutput, error) {
	raw, found, err := s.store.GetAppSetting(ctx, homeLayoutSettingKey)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	if !found || strings.TrimSpace(raw) == "" {
		return &getHomePreferencesOutput{Body: defaultHomePreferences()}, nil
	}
	var saved persistedHomePreferences
	if err := json.Unmarshal([]byte(raw), &saved); err != nil {
		return &getHomePreferencesOutput{Body: defaultHomePreferences()}, nil
	}
	shelves := make([]homeShelfDTO, 0, len(saved.Shelves))
	seen := make(map[string]struct{}, len(saved.Shelves))
	for _, rawShelf := range saved.Shelves {
		norm, err := normalizeHomeShelf(rawShelf, false)
		if err != nil {
			continue
		}
		if _, dup := seen[norm.ID]; dup {
			continue
		}
		seen[norm.ID] = struct{}{}
		shelves = append(shelves, norm)
		if len(shelves) >= maxHomeShelves {
			break
		}
	}
	return &getHomePreferencesOutput{
		Body: homePreferencesDTO{
			Version:      homeLayoutVersion,
			Customized:   true,
			ShowAllBooks: saved.ShowAllBooks,
			Shelves:      shelves,
		},
	}, nil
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
	if len(in.Body.Shelves) > maxHomeShelves {
		return nil, validationProblem(fmt.Sprintf("too many shelves (max %d)", maxHomeShelves))
	}
	shelves := make([]homeShelfDTO, 0, len(in.Body.Shelves))
	seen := make(map[string]struct{}, len(in.Body.Shelves))
	for _, rawShelf := range in.Body.Shelves {
		norm, err := normalizeHomeShelf(rawShelf, true)
		if err != nil {
			return nil, err
		}
		if _, dup := seen[norm.ID]; dup {
			return nil, validationProblem(fmt.Sprintf("duplicate shelf id %q", norm.ID))
		}
		seen[norm.ID] = struct{}{}
		shelves = append(shelves, norm)
	}

	payload := persistedHomePreferences{
		Version:      homeLayoutVersion,
		ShowAllBooks: in.Body.ShowAllBooks,
		Shelves:      shelves,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, serverProblem(err)
	}
	if err := s.store.SetAppSetting(ctx, homeLayoutSettingKey, string(data)); err != nil {
		return nil, storeProblem(err, "")
	}

	return &updateHomePreferencesOutput{
		Body: homePreferencesDTO{
			Version:      homeLayoutVersion,
			Customized:   true,
			ShowAllBooks: payload.ShowAllBooks,
			Shelves:      shelves,
		},
	}, nil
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
