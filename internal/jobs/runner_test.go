package jobs

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"nana/internal/store"
)

func openTestStore(t *testing.T) *store.Store {
	t.Helper()
	st, err := store.Open(store.Options{
		DBPath:      filepath.Join(t.TempDir(), "nana.db"),
		MaxMemoryMB: 32,
		ReaderConns: 2,
	})
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestRunnerDeduplicationCancelAndClose(t *testing.T) {
	st := openTestStore(t)
	runner := NewRunner(st)
	ctx := context.Background()

	started := make(chan struct{})
	release := make(chan struct{})

	id1, already1, err := runner.Start(ctx, "test_task", map[string]any{"phase": "init"}, func(jobCtx, _ context.Context, report ReportFunc) (map[string]any, error) {
		close(started)
		select {
		case <-jobCtx.Done():
			return map[string]any{"stopped": true}, jobCtx.Err()
		case <-release:
			return map[string]any{"ok": true}, nil
		}
	})
	if err != nil || already1 || id1 <= 0 {
		t.Fatalf("Start #1: id=%d already=%v err=%v", id1, already1, err)
	}
	<-started

	id2, already2, err := runner.Start(ctx, "test_task", nil, func(context.Context, context.Context, ReportFunc) (map[string]any, error) {
		return nil, nil
	})
	if err != nil || !already2 || id2 != id1 {
		t.Fatalf("Start #2 dedup failed: id=%d already=%v err=%v", id2, already2, err)
	}

	if !runner.Cancel(id1) {
		t.Fatalf("expected Cancel(%d) to return true", id1)
	}
	close(release)

	deadline := time.Now().Add(3 * time.Second)
	for {
		js, err := st.GetJob(ctx, id1)
		if err != nil {
			t.Fatalf("GetJob: %v", err)
		}
		if js.State == "cancelled" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("expected cancelled state, got %+v", js)
		}
		time.Sleep(10 * time.Millisecond)
	}

	// Failure path records "failed" state and error string.
	id3, already3, err := runner.Start(ctx, "fail_task", nil, func(context.Context, context.Context, ReportFunc) (map[string]any, error) {
		return map[string]any{"step": 1}, errors.New("boom")
	})
	if err != nil || already3 {
		t.Fatalf("Start fail_task: id=%d already=%v err=%v", id3, already3, err)
	}
	deadline = time.Now().Add(3 * time.Second)
	for {
		js, err := st.GetJob(ctx, id3)
		if err != nil {
			t.Fatalf("GetJob fail_task: %v", err)
		}
		if js.State == "failed" {
			if js.Error != "boom" {
				t.Fatalf("expected error 'boom', got %q", js.Error)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("expected failed state, got %+v", js)
		}
		time.Sleep(10 * time.Millisecond)
	}

	runner.Close()
	if _, _, err := runner.Start(ctx, "after_close", nil, func(context.Context, context.Context, ReportFunc) (map[string]any, error) {
		return nil, nil
	}); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled after Close, got %v", err)
	}
}

func TestRunnerPanicRecoveryAndCloseMarksCancelled(t *testing.T) {
	st := openTestStore(t)
	runner := NewRunner(st)
	ctx := context.Background()

	idPanic, _, err := runner.Start(ctx, "panic_task", nil, func(context.Context, context.Context, ReportFunc) (map[string]any, error) {
		panic("unexpected boom")
	})
	if err != nil {
		t.Fatalf("Start panic_task: %v", err)
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		js, err := st.GetJob(ctx, idPanic)
		if err != nil {
			t.Fatalf("GetJob panic_task: %v", err)
		}
		if js.State == "failed" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("expected failed state after panic, got %+v", js)
		}
		time.Sleep(10 * time.Millisecond)
	}

	started := make(chan struct{})
	idRun, _, err := runner.Start(ctx, "shutdown_task", nil, func(jobCtx, _ context.Context, _ ReportFunc) (map[string]any, error) {
		close(started)
		<-jobCtx.Done()
		return nil, jobCtx.Err()
	})
	if err != nil {
		t.Fatalf("Start shutdown_task: %v", err)
	}
	<-started
	runner.Close()

	js, err := st.GetJob(ctx, idRun)
	if err != nil {
		t.Fatalf("GetJob shutdown_task: %v", err)
	}
	if js.State != "cancelled" {
		t.Fatalf("expected cancelled state after runner.Close, got %q", js.State)
	}
}
