package config

import (
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Config holds runtime configuration for the standalone nana server.
type Config struct {
	Port            string
	ContentDir      string
	DataDir         string
	DBPath          string
	ThumbDir        string
	RulesPath       string
	StaticDir       string
	ScanInterval    time.Duration
	WatchFS         bool
	ThumbWorkers    int
	PageCacheMaxMB  int64
	ZipCacheEntries int
	SQLiteMaxMemMB  int64
	SQLiteReaders   int
	ArchivesPerPage int
	MaxUploadMB     int64
	LogLevel        slog.Level
}

// Load reads configuration from environment variables with sensible defaults.
func Load() Config {
	port := envString("PORT", "8080")
	contentDir := envString("NANA_CONTENT_DIR", "/content")
	dataDir := envString("NANA_DATA_DIR", "/data")
	dbPath := envString("NANA_DB_PATH", filepath.Join(dataDir, "nana.db"))
	thumbDir := envString("NANA_THUMB_DIR", filepath.Join(dataDir, "thumbs"))
	rulesPath := strings.TrimSpace(os.Getenv("NANA_RULES_PATH"))
	if rulesPath == "" {
		// Automatically pick up rules.json in dataDir if present.
		candidate := filepath.Join(dataDir, "rules.json")
		if _, err := os.Stat(candidate); err == nil {
			rulesPath = candidate
		}
	}
	staticDir := strings.TrimSpace(os.Getenv("NANA_STATIC_DIR"))

	logLevel := envLevel("NANA_LOG_LEVEL", slog.LevelInfo)

	scanInterval := envDuration("NANA_SCAN_INTERVAL", 10*time.Minute)
	watchFS := envBool("NANA_WATCH_FS", true)

	defaultWorkers := min(max(runtime.GOMAXPROCS(0), 1), 4)
	thumbWorkers := envInt("NANA_THUMB_WORKERS", defaultWorkers)
	if thumbWorkers < 1 {
		thumbWorkers = 1
	}

	pageCacheMaxMB := int64(envInt("NANA_PAGE_CACHE_MB", 512))
	if pageCacheMaxMB < 32 {
		pageCacheMaxMB = 32
	}

	zipCacheEntries := envInt("NANA_ZIP_CACHE_ENTRIES", 48)
	if zipCacheEntries < 4 {
		zipCacheEntries = 4
	}

	sqliteMaxMemMB := int64(envInt("NANA_SQLITE_MAX_MEM_MB", 32))
	if sqliteMaxMemMB < 16 {
		sqliteMaxMemMB = 16
	}

	sqliteReaders := envInt("NANA_SQLITE_READERS", 4)
	if sqliteReaders < 1 {
		sqliteReaders = 1
	} else if sqliteReaders > 16 {
		sqliteReaders = 16
	}

	archivesPerPage := envInt("NANA_ARCHIVES_PER_PAGE", 100)
	if archivesPerPage < 10 {
		archivesPerPage = 10
	}
	if archivesPerPage > 1000 {
		archivesPerPage = 1000
	}

	maxUploadMB := int64(envInt("NANA_MAX_UPLOAD_MB", 2048))
	if maxUploadMB < 1 {
		maxUploadMB = 1
	}

	return Config{
		Port:            port,
		ContentDir:      contentDir,
		DataDir:         dataDir,
		DBPath:          dbPath,
		ThumbDir:        thumbDir,
		RulesPath:       rulesPath,
		StaticDir:       staticDir,
		ScanInterval:    scanInterval,
		WatchFS:         watchFS,
		ThumbWorkers:    thumbWorkers,
		PageCacheMaxMB:  pageCacheMaxMB,
		ZipCacheEntries: zipCacheEntries,
		SQLiteMaxMemMB:  sqliteMaxMemMB,
		SQLiteReaders:   sqliteReaders,
		ArchivesPerPage: archivesPerPage,
		MaxUploadMB:     maxUploadMB,
		LogLevel:        logLevel,
	}
}

// envLevel parses a slog level name (debug/info/warn/warning/error, case-insensitive),
// falling back to fallback when unset or unparsable, matching the other env* helpers.
func envLevel(key string, fallback slog.Level) slog.Level {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	if strings.EqualFold(v, "warning") {
		return slog.LevelWarn
	}
	var lvl slog.Level
	if err := lvl.UnmarshalText([]byte(v)); err != nil {
		return fallback
	}
	return lvl
}

func envString(key, fallback string) string {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	return v
}

func envInt(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}

func envBool(key string, fallback bool) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	switch v {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func envDuration(key string, fallback time.Duration) time.Duration {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	if v == "0" || strings.EqualFold(v, "off") || strings.EqualFold(v, "false") {
		return 0
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		return fallback
	}
	if d < 0 {
		return 0
	}
	return d
}
