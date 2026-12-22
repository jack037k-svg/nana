package library

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"nana/internal/store"
)

const (
	homeLayoutSettingKey = "home_layout_v1"
	homeLayoutVersion    = 1
	maxHomeShelves       = 30
	defaultShelfLimit    = 12
	defaultArtistRows    = 3
)

// HomeShelf describes one configurable shelf on the home screen.
type HomeShelf struct {
	ID            string `json:"id"`
	Type          string `json:"type"`
	Visible       bool   `json:"visible"`
	Title         string `json:"title,omitempty"`
	Category      string `json:"category,omitempty"`
	Filter        string `json:"filter,omitempty"`
	NewOnly       bool   `json:"newOnly,omitempty"`
	FavoriteOnly  bool   `json:"favoriteOnly,omitempty"`
	HideCompleted bool   `json:"hideCompleted,omitempty"`
	UntaggedOnly  bool   `json:"untaggedOnly,omitempty"`
	Sort          string `json:"sort,omitempty"`
	Order         string `json:"order,omitempty"`
	Limit         int    `json:"limit,omitempty"`
	RowCount      int    `json:"rowCount,omitempty"`
}

// HomePreferences holds synchronized home screen layout settings.
type HomePreferences struct {
	Version      int
	Customized   bool
	ShowAllBooks bool
	Shelves      []HomeShelf
}

type persistedHomePreferences struct {
	Version      int         `json:"version"`
	ShowAllBooks bool        `json:"showAllBooks"`
	Shelves      []HomeShelf `json:"shelves"`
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

// DefaultHomePreferences returns the built-in default home shelf layout.
func DefaultHomePreferences() HomePreferences {
	return HomePreferences{
		Version:      homeLayoutVersion,
		Customized:   false,
		ShowAllBooks: true,
		Shelves: []HomeShelf{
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

func normalizeHomeShelf(in HomeShelf, strict bool) (HomeShelf, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" {
		return HomeShelf{}, fmt.Errorf("%w: shelf id is required", store.ErrInvalidInput)
	}
	if len(id) > 64 {
		return HomeShelf{}, fmt.Errorf("%w: shelf id is too long", store.ErrInvalidInput)
	}
	title := strings.TrimSpace(in.Title)
	limit := clampRange(in.Limit, 1, 24, defaultShelfLimit)

	switch in.Type {
	case "continue":
		return HomeShelf{
			ID:      id,
			Type:    "continue",
			Visible: in.Visible,
			Title:   title,
			Limit:   limit,
		}, nil
	case "random_artists":
		return HomeShelf{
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
				return HomeShelf{}, fmt.Errorf("%w: invalid shelf sort %q", store.ErrInvalidInput, sort)
			}
			sort = "dateAdded"
		}
		order := strings.TrimSpace(in.Order)
		if order == "" {
			order = "desc"
		} else if order != "asc" && order != "desc" {
			if strict {
				return HomeShelf{}, fmt.Errorf("%w: invalid shelf order %q", store.ErrInvalidInput, order)
			}
			order = "desc"
		}
		return HomeShelf{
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
		return HomeShelf{}, fmt.Errorf("%w: invalid shelf type %q", store.ErrInvalidInput, in.Type)
	}
}

// GetHomePreferences loads and normalizes the saved home layout preferences.
func (s *Service) GetHomePreferences(ctx context.Context) (HomePreferences, error) {
	raw, found, err := s.store.GetAppSetting(ctx, homeLayoutSettingKey)
	if err != nil {
		return HomePreferences{}, err
	}
	if !found || strings.TrimSpace(raw) == "" {
		return DefaultHomePreferences(), nil
	}
	var saved persistedHomePreferences
	if err := json.Unmarshal([]byte(raw), &saved); err != nil {
		return DefaultHomePreferences(), nil
	}
	shelves := make([]HomeShelf, 0, len(saved.Shelves))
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
	return HomePreferences{
		Version:      homeLayoutVersion,
		Customized:   true,
		ShowAllBooks: saved.ShowAllBooks,
		Shelves:      shelves,
	}, nil
}

// UpdateHomePreferences validates strictly and persists home layout preferences.
func (s *Service) UpdateHomePreferences(ctx context.Context, showAllBooks bool, inShelves []HomeShelf) (HomePreferences, error) {
	if len(inShelves) > maxHomeShelves {
		return HomePreferences{}, fmt.Errorf("%w: too many shelves (max %d)", store.ErrInvalidInput, maxHomeShelves)
	}
	shelves := make([]HomeShelf, 0, len(inShelves))
	seen := make(map[string]struct{}, len(inShelves))
	for _, rawShelf := range inShelves {
		norm, err := normalizeHomeShelf(rawShelf, true)
		if err != nil {
			return HomePreferences{}, err
		}
		if _, dup := seen[norm.ID]; dup {
			return HomePreferences{}, fmt.Errorf("%w: duplicate shelf id %q", store.ErrInvalidInput, norm.ID)
		}
		seen[norm.ID] = struct{}{}
		shelves = append(shelves, norm)
	}

	payload := persistedHomePreferences{
		Version:      homeLayoutVersion,
		ShowAllBooks: showAllBooks,
		Shelves:      shelves,
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return HomePreferences{}, err
	}
	if err := s.store.SetAppSetting(ctx, homeLayoutSettingKey, string(data)); err != nil {
		return HomePreferences{}, err
	}
	return HomePreferences{
		Version:      homeLayoutVersion,
		Customized:   true,
		ShowAllBooks: payload.ShowAllBooks,
		Shelves:      shelves,
	}, nil
}
