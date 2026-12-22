package httputil

import "strings"

// MatchesETag checks RFC 9110 If-None-Match header values using weak comparison.
// It supports "*", comma-separated lists, and strong/weak ETag prefixes.
func MatchesETag(headerVal, quotedETag string) bool {
	if headerVal == "" || quotedETag == "" {
		return false
	}
	target := strings.TrimPrefix(quotedETag, "W/")
	for _, part := range strings.Split(headerVal, ",") {
		cand := strings.TrimSpace(part)
		if cand == "*" {
			return true
		}
		if strings.TrimPrefix(cand, "W/") == target {
			return true
		}
	}
	return false
}
