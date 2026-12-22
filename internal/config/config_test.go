package config

import (
	"log/slog"
	"testing"
)

func TestEnvLevel(t *testing.T) {
	cases := []struct {
		name string
		val  string
		want slog.Level
	}{
		{"unset falls back", "", slog.LevelInfo},
		{"debug", "debug", slog.LevelDebug},
		{"uppercase INFO", "INFO", slog.LevelInfo},
		{"mixed-case Warn", "Warn", slog.LevelWarn},
		{"warning alias", "warning", slog.LevelWarn},
		{"error with spaces", " error ", slog.LevelError},
		{"invalid falls back", "verbose", slog.LevelInfo},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("NANA_LOG_LEVEL", tc.val)
			if got := envLevel("NANA_LOG_LEVEL", slog.LevelInfo); got != tc.want {
				t.Fatalf("envLevel(%q) = %v, want %v", tc.val, got, tc.want)
			}
		})
	}
}

func TestLoadLogLevelDefault(t *testing.T) {
	t.Setenv("NANA_LOG_LEVEL", "")
	if got := Load().LogLevel; got != slog.LevelInfo {
		t.Fatalf("Load().LogLevel = %v, want %v", got, slog.LevelInfo)
	}
	t.Setenv("NANA_LOG_LEVEL", "debug")
	if got := Load().LogLevel; got != slog.LevelDebug {
		t.Fatalf("Load().LogLevel = %v, want %v", got, slog.LevelDebug)
	}
}

func TestConfigBoundsAndDuration(t *testing.T) {
	t.Setenv("NANA_SQLITE_MAX_MEM_MB", "4")
	t.Setenv("NANA_SQLITE_READERS", "64")
	t.Setenv("NANA_SCAN_INTERVAL", "-5m")
	cfg := Load()
	if cfg.SQLiteMaxMemMB != 16 {
		t.Fatalf("SQLiteMaxMemMB=%d, want floor 16", cfg.SQLiteMaxMemMB)
	}
	if cfg.SQLiteReaders != 16 {
		t.Fatalf("SQLiteReaders=%d, want cap 16", cfg.SQLiteReaders)
	}
	if cfg.ScanInterval != 0 {
		t.Fatalf("ScanInterval=%v, want 0 for negative duration", cfg.ScanInterval)
	}

	t.Setenv("NANA_SCAN_INTERVAL", "off")
	if got := Load().ScanInterval; got != 0 {
		t.Fatalf("ScanInterval(off)=%v, want 0", got)
	}
}
