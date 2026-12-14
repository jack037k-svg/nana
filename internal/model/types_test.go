package model

import "testing"

func TestNaturalSortKeyMixedDigits(t *testing.T) {
	if got, want := NaturalSortKey("Vol 1０"), NaturalSortKey("Vol 10"); got != want {
		t.Fatalf("mixed ASCII/fullwidth digits mismatch: got %q, want %q", got, want)
	}
	if !(NaturalSortKey("Vol 2") < NaturalSortKey("Vol 1０")) {
		t.Fatalf("expected Vol 2 < Vol 1０")
	}
}

func TestIsValidTagNamespace(t *testing.T) {
	for _, valid := range []string{"artist", "date_added", "group-1", "_custom"} {
		if !IsValidTagNamespace(valid) {
			t.Fatalf("expected %q to be valid namespace", valid)
		}
	}
	for _, invalid := range []string{"", "1abc", "http://x", "a:b", "a b"} {
		if IsValidTagNamespace(invalid) {
			t.Fatalf("expected %q to be invalid namespace", invalid)
		}
	}
}
