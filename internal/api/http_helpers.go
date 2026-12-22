package api

import (
	"mime"
	"strings"
)

const (
	cacheControlPage             = "private, max-age=86400, immutable"
	cacheControlThumbnail        = "private, no-cache"
	cacheControlNoStore          = "no-store"
	contentSecurityPolicySandbox = "default-src 'none'; sandbox"
)

func isReservedNamespace(ns string) bool {
	return strings.EqualFold(strings.TrimSpace(ns), "date_added")
}

func stripControlChars(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c < 0x20 || c == 0x7f {
			continue
		}
		b.WriteByte(c)
	}
	return b.String()
}

// contentDispositionAttachment builds an RFC 6266 / RFC 5987 Content-Disposition header.
func contentDispositionAttachment(filename string) string {
	clean := strings.TrimSpace(stripControlChars(filename))
	if clean == "" {
		clean = "download.cbz"
	}
	cd := mime.FormatMediaType("attachment", map[string]string{"filename": clean})
	if cd == "" {
		return `attachment; filename="download.cbz"`
	}
	return cd
}
