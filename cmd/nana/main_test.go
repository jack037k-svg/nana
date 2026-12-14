package main

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"strings"
	"testing"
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
