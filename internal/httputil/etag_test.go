package httputil

import "testing"

func TestMatchesETag(t *testing.T) {
	cases := []struct {
		name   string
		header string
		target string
		want   bool
	}{
		{"empty_header", "", `"abc"`, false},
		{"empty_target", `"abc"`, "", false},
		{"exact_strong", `"abc"`, `"abc"`, true},
		{"weak_header_strong_target", `W/"abc"`, `"abc"`, true},
		{"strong_header_weak_target", `"abc"`, `W/"abc"`, true},
		{"both_weak", `W/"abc"`, `W/"abc"`, true},
		{"wildcard", `*`, `"abc"`, true},
		{"list_match", `"one", W/"two", "three"`, `"two"`, true},
		{"list_wildcard", `"one", *`, `"two"`, true},
		{"mismatch", `"one", "two"`, `"three"`, false},
		{"whitespace", `  "abc"  `, `"abc"`, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := MatchesETag(tc.header, tc.target); got != tc.want {
				t.Fatalf("MatchesETag(%q, %q) = %v, want %v", tc.header, tc.target, got, tc.want)
			}
		})
	}
}
