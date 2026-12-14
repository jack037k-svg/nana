package singleflight

import (
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestGroupCoalescesConcurrentCalls(t *testing.T) {
	var g Group[string, int]
	var runs atomic.Int32
	start := make(chan struct{})

	const n = 8
	var wg sync.WaitGroup
	results := make([]int, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-start
			v, err := g.Do("k", func() (int, error) {
				runs.Add(1)
				time.Sleep(20 * time.Millisecond)
				return 42, nil
			})
			if err != nil {
				t.Errorf("unexpected err: %v", err)
			}
			results[idx] = v
		}(i)
	}
	close(start)
	wg.Wait()

	if runs.Load() != 1 {
		t.Fatalf("expected 1 execution, got %d", runs.Load())
	}
	for i, v := range results {
		if v != 42 {
			t.Fatalf("result[%d] = %d, want 42", i, v)
		}
	}
}

func TestGroupPanicDoesNotDeadlock(t *testing.T) {
	var g Group[string, string]
	entered := make(chan struct{})
	release := make(chan struct{})

	var wg sync.WaitGroup
	var panicCount atomic.Int32

	wg.Add(1)
	go func() {
		defer wg.Done()
		defer func() {
			if r := recover(); r != nil {
				panicCount.Add(1)
			}
		}()
		_, _ = g.Do("boom", func() (string, error) {
			close(entered)
			<-release
			panic("kaboom")
		})
	}()

	<-entered
	wg.Add(1)
	go func() {
		defer wg.Done()
		defer func() {
			if r := recover(); r != nil {
				panicCount.Add(1)
			}
		}()
		_, _ = g.Do("boom", func() (string, error) {
			return "should-not-run", nil
		})
	}()

	time.Sleep(10 * time.Millisecond)
	close(release)
	wg.Wait()

	if panicCount.Load() != 2 {
		t.Fatalf("expected both callers to observe panic, got %d", panicCount.Load())
	}

	// Subsequent call on the same key must succeed cleanly without deadlock.
	v, err := g.Do("boom", func() (string, error) {
		return "recovered", nil
	})
	if err != nil || v != "recovered" {
		t.Fatalf("post-panic call failed: v=%q err=%v", v, err)
	}
}
