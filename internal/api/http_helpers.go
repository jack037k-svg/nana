package api

import (
	"strings"
)

const (
	cacheControlPage      = "private, max-age=86400, immutable"
	cacheControlThumbnail = "private, no-cache"
	cacheControlNoStore   = "no-store"
)

// matchesETag checks RFC 9110 If-None-Match header values (supports "*", weak tags, and comma lists).
func matchesETag(headerVal, quotedETag string) bool {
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

func sanitizeHeaderFilename(name string) string {
	return strings.NewReplacer(`"`, `'`, "\r", "", "\n", "").Replace(name)
}
