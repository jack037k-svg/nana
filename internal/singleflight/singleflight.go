package singleflight

import "sync"

type call[V any] struct {
	wg       sync.WaitGroup
	val      V
	err      error
	panicked bool
	panicVal any
}

// Group suppresses duplicate concurrent calls for the same key.
// Unlike naive implementations, panics inside fn are properly cleaned up via defer
// so waiting goroutines never deadlock and subsequent calls can proceed cleanly.
type Group[K comparable, V any] struct {
	mu    sync.Mutex
	calls map[K]*call[V]
}

// Do executes fn for key, coalescing concurrent invocations with the same key.
func (g *Group[K, V]) Do(key K, fn func() (V, error)) (V, error) {
	g.mu.Lock()
	if g.calls == nil {
		g.calls = make(map[K]*call[V])
	}
	if c, ok := g.calls[key]; ok {
		g.mu.Unlock()
		c.wg.Wait()
		if c.panicked {
			panic(c.panicVal)
		}
		return c.val, c.err
	}
	c := new(call[V])
	c.wg.Add(1)
	g.calls[key] = c
	g.mu.Unlock()

	func() {
		normalReturn := false
		defer func() {
			if !normalReturn {
				c.panicked = true
				c.panicVal = recover()
			}
			g.mu.Lock()
			delete(g.calls, key)
			g.mu.Unlock()
			c.wg.Done()
		}()
		c.val, c.err = fn()
		normalReturn = true
	}()

	if c.panicked {
		panic(c.panicVal)
	}
	return c.val, c.err
}
