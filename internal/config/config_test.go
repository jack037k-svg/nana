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
