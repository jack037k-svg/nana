package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
)

func TestAppSettingsRoundTrip(t *testing.T) {
	ctx := context.Background()
	st, err := Open(Options{
		DBPath:          filepath.Join(t.TempDir(), "nana.db"),
		MaxMemoryMB:     32,
		ReaderConns:     2,
		ArchivesPerPage: 50,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	// Missing key returns found=false.
	if val, found, err := st.GetAppSetting(ctx, "missing_key"); err != nil {
		t.Fatalf("GetAppSetting missing: %v", err)
	} else if found || val != "" {
		t.Fatalf("want empty/false for missing key, got %q/%v", val, found)
	}

	// Empty key rejected.
	if _, _, err := st.GetAppSetting(ctx, ""); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("GetAppSetting empty key: got %v, want ErrInvalidInput", err)
	}
	if err := st.SetAppSetting(ctx, "", "x"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("SetAppSetting empty key: got %v, want ErrInvalidInput", err)
	}

	// Set + Get round-trip.
	if err := st.SetAppSetting(ctx, "home_layout_v1", `{"version":1}`); err != nil {
		t.Fatalf("SetAppSetting insert: %v", err)
	}
	val, found, err := st.GetAppSetting(ctx, "home_layout_v1")
	if err != nil || !found || val != `{"version":1}` {
		t.Fatalf("GetAppSetting after insert: val=%q found=%v err=%v", val, found, err)
	}

	// Overwrite existing key.
	if err := st.SetAppSetting(ctx, "home_layout_v1", `{"version":1,"showAllBooks":false}`); err != nil {
		t.Fatalf("SetAppSetting update: %v", err)
	}
	val, found, err = st.GetAppSetting(ctx, "home_layout_v1")
	if err != nil || !found || val != `{"version":1,"showAllBooks":false}` {
		t.Fatalf("GetAppSetting after update: val=%q found=%v err=%v", val, found, err)
	}
}
