package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHomePreferencesAPI(t *testing.T) {
	mux, _ := setupTestAPI(t)

	// 1. Default GET returns customized=false and 4 default shelves.
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/preferences/home", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET default status=%d body=%s", rec.Code, rec.Body.String())
	}
	var defResp homePreferencesDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &defResp); err != nil {
		t.Fatalf("decode default: %v", err)
	}
	if defResp.Version != 1 || defResp.Customized || !defResp.ShowAllBooks || len(defResp.Shelves) != 4 {
		t.Fatalf("unexpected default prefs: %+v", defResp)
	}

	// 2. PUT custom shelves + showAllBooks=false persists and strips irrelevant fields.
	putBody := `{
		"showAllBooks": false,
		"shelves": [
			{"id": "c1", "type": "continue", "visible": true, "title": "  Reading  ", "category": "ignored", "limit": 6},
			{"id": "q1", "type": "query", "visible": true, "category": "fantasy", "filter": "adventure, -draft", "newOnly": true, "favoriteOnly": false, "sort": "random", "order": "desc", "limit": 18, "rowCount": 5},
			{"id": "q2", "type": "query", "visible": false},
			{"id": "a1", "type": "random_artists", "visible": true, "rowCount": 2, "limit": 8, "sort": "random"}
		]
	}`
	req := httptest.NewRequest(http.MethodPut, "/api/v1/preferences/home", strings.NewReader(putBody))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT custom status=%d body=%s", rec.Code, rec.Body.String())
	}
	var putResp homePreferencesDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &putResp); err != nil {
		t.Fatalf("decode put: %v", err)
	}
	if !putResp.Customized || putResp.ShowAllBooks || len(putResp.Shelves) != 4 {
		t.Fatalf("unexpected put response: %+v", putResp)
	}
	if putResp.Shelves[0].Title != "Reading" || putResp.Shelves[0].Category != "" {
		t.Fatalf("continue shelf normalization failed: %+v", putResp.Shelves[0])
	}
	if putResp.Shelves[1].RowCount != 0 || putResp.Shelves[1].Sort != "random" || putResp.Shelves[1].Limit != 18 {
		t.Fatalf("query shelf normalization failed: %+v", putResp.Shelves[1])
	}
	if putResp.Shelves[2].Sort != "dateAdded" || putResp.Shelves[2].Order != "desc" || putResp.Shelves[2].Limit != 12 {
		t.Fatalf("query defaults failed: %+v", putResp.Shelves[2])
	}
	if putResp.Shelves[3].Sort != "" || putResp.Shelves[3].RowCount != 2 || putResp.Shelves[3].Limit != 8 {
		t.Fatalf("random_artists normalization failed: %+v", putResp.Shelves[3])
	}

	// 3. Subsequent GET returns persisted layout.
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/preferences/home", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET saved status=%d body=%s", rec.Code, rec.Body.String())
	}
	var getResp homePreferencesDTO
	if err := json.Unmarshal(rec.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("decode saved: %v", err)
	}
	if !getResp.Customized || getResp.ShowAllBooks || len(getResp.Shelves) != 4 || getResp.Shelves[1].Category != "fantasy" {
		t.Fatalf("unexpected saved prefs: %+v", getResp)
	}

	// 4. Empty shelves array is allowed and returned as [] (not null).
	req = httptest.NewRequest(http.MethodPut, "/api/v1/preferences/home", strings.NewReader(`{"showAllBooks":false,"shelves":[]}`))
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT empty shelves status=%d body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"shelves":[]`) {
		t.Fatalf("expected non-null empty shelves array, got %s", rec.Body.String())
	}
}

func TestHomePreferencesValidation(t *testing.T) {
	mux, _ := setupTestAPI(t)

	// Build >30 shelves payload.
	tooMany := make([]string, 31)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf(`{"id":"s%d","type":"query","visible":true}`, i)
	}
	cases := []struct {
		name string
		body string
	}{
		{"duplicate_id", `{"showAllBooks":true,"shelves":[{"id":"dup","type":"continue","visible":true},{"id":"dup","type":"query","visible":true}]}`},
		{"empty_id", `{"showAllBooks":true,"shelves":[{"id":"   ","type":"query","visible":true}]}`},
		{"invalid_type", `{"showAllBooks":true,"shelves":[{"id":"x","type":"magic","visible":true}]}`},
		{"invalid_sort", `{"showAllBooks":true,"shelves":[{"id":"x","type":"query","visible":true,"sort":"bogus"}]}`},
		{"invalid_order", `{"showAllBooks":true,"shelves":[{"id":"x","type":"query","visible":true,"order":"sideways"}]}`},
		{"too_many_shelves", `{"showAllBooks":true,"shelves":[` + strings.Join(tooMany, ",") + `]}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPut, "/api/v1/preferences/home", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code < 400 || rec.Code >= 500 {
				t.Fatalf("%s: expected 4xx, got status=%d body=%s", tc.name, rec.Code, rec.Body.String())
			}
		})
	}
}
