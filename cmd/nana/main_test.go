package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"nana/internal/config"
)

func TestIsPermissionErr(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{name: "nil", err: nil, want: false},
		{name: "wrapped fs.ErrPermission", err: fmt.Errorf("open store: %w", fs.ErrPermission), want: true},
		{name: "sqlite permission denied string", err: errors.New("open store: sqlite3: unable to open database file: open /data/nana.db: permission denied"), want: true},
		{name: "other error", err: errors.New("bind: address already in use"), want: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isPermissionErr(tc.err); got != tc.want {
				t.Fatalf("isPermissionErr(%v) = %v, want %v", tc.err, got, tc.want)
			}
		})
	}
}

func TestLogPermissionHint(t *testing.T) {
	t.Run("logs hint on unix permission error", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&buf, nil))
		err := errors.New("open /data/nana.db: permission denied")

		logPermissionHint(logger, err, "/data", 65532, 65532)

		out := buf.String()
		if !strings.Contains(out, "uid=65532") || !strings.Contains(out, "gid=65532") || !strings.Contains(out, "dataDir=/data") {
			t.Fatalf("unexpected log output: %q", out)
		}
	})

	t.Run("skips hint when uid is negative", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&buf, nil))

		logPermissionHint(logger, fs.ErrPermission, "/data", -1, -1)

		if buf.Len() != 0 {
			t.Fatalf("expected no log output, got %q", buf.String())
		}
	})

	t.Run("skips hint on non-permission error", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&buf, nil))

		logPermissionHint(logger, errors.New("disk full"), "/data", 1000, 1000)

		if buf.Len() != 0 {
			t.Fatalf("expected no log output, got %q", buf.String())
		}
	})
}

func TestRunTestRulesAndImportAutoDiscoversRules(t *testing.T) {
	tmp := t.TempDir()
	rulesPath := filepath.Join(tmp, "rules.json")
	rulesJSON := `{
		"pathSegments": [{"index": 0, "namespace": "artist"}],
		"testCases": [
			{"path": "CreatorA/Sample.cbz", "title": "Sample", "tags": ["artist:CreatorA"]}
		]
	}`
	if err := os.WriteFile(rulesPath, []byte(rulesJSON), 0o644); err != nil {
		t.Fatalf("write rules: %v", err)
	}

	var out bytes.Buffer
	if err := runTestRules([]string{"--rules", rulesPath}, config.Config{}, &out); err != nil {
		t.Fatalf("runTestRules failed: %v\nout:\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "1/1 passed") {
		t.Fatalf("expected 1/1 passed summary, got:\n%s", out.String())
	}

	// Verify runImportLRR auto-discovers <data>/rules.json when --rules is omitted.
	contentDir := filepath.Join(tmp, "content")
	dataDir := filepath.Join(tmp, "data")
	_ = os.MkdirAll(filepath.Join(contentDir, "CreatorZ"), 0o755)
	_ = os.MkdirAll(dataDir, 0o755)
	if err := os.WriteFile(filepath.Join(dataDir, "rules.json"), []byte(rulesJSON), 0o644); err != nil {
		t.Fatalf("write data rules: %v", err)
	}

	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	img.SetRGBA(0, 0, color.RGBA{1, 2, 3, 255})
	var jpg bytes.Buffer
	_ = jpeg.Encode(&jpg, img, nil)
	f, err := os.Create(filepath.Join(contentDir, "CreatorZ", "Book.cbz"))
	if err != nil {
		t.Fatalf("create cbz: %v", err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.Create("01.jpg")
	_, _ = w.Write(jpg.Bytes())
	_ = zw.Close()
	_ = f.Close()

	backupPath := filepath.Join(tmp, "backup.json")
	_ = os.WriteFile(backupPath, []byte(`{"archives":[],"categories":[],"tankoubons":[]}`), 0o644)

	var logBuf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logBuf, nil))
	cfg := config.Config{SQLiteMaxMemMB: 32, SQLiteReaders: 2, ArchivesPerPage: 100, ThumbWorkers: 2}
	if err := runImportLRR([]string{"--backup", backupPath, "--content", contentDir, "--data", dataDir}, cfg, logger); err != nil {
		t.Fatalf("runImportLRR failed: %v", err)
	}
	if !strings.Contains(logBuf.String(), filepath.Join(dataDir, "rules.json")) {
		t.Fatalf("expected runImportLRR to auto-discover data/rules.json, log:\n%s", logBuf.String())
	}
}
