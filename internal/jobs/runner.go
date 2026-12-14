package jobs

import (
	"context"
	"sync"
	"time"

	"nana/internal/store"
)

const defaultProgressInterval = 500 * time.Millisecond

// ReportFunc persists throttled (or forced) progress notes for an active job.
type ReportFunc func(notes map[string]any, force bool)

// RunFunc executes a tracked background job and returns final notes and an optional error.
// jobCtx is canceled on individual job cancellation or runner shutdown;
// writeCtx is canceled only on runner shutdown so final status writes still succeed on cancel.
type RunFunc func(jobCtx context.Context, writeCtx context.Context, report ReportFunc) (map[string]any, error)

type runningJob struct {
	id     int64
	task   string
	cancel context.CancelFunc
}

// Runner executes deduplicated, cancellable background jobs persisted to SQLite.
type Runner struct {
	store            *store.Store
	progressInterval time.Duration

	mu            sync.Mutex
	closed        bool
	activeJobs    map[int64]*runningJob
	activeByTask  map[string]int64
	startingTasks map[string]chan struct{}

	bgCtx    context.Context
	bgCancel context.CancelFunc
	wg       sync.WaitGroup
}

// NewRunner creates a new background job runner backed by st.
func NewRunner(st *store.Store) *Runner {
	bgCtx, bgCancel := context.WithCancel(context.Background())
	return &Runner{
		store:            st,
		progressInterval: defaultProgressInterval,
		activeJobs:       make(map[int64]*runningJob),
		activeByTask:     make(map[string]int64),
		startingTasks:    make(map[string]chan struct{}),
		bgCtx:            bgCtx,
		bgCancel:         bgCancel,
	}
}

// Close cancels all running jobs and waits for them to exit cleanly.
func (r *Runner) Close() {
	r.mu.Lock()
	r.closed = true
	r.mu.Unlock()
	r.bgCancel()
	r.wg.Wait()
}

// Cancel signals cancellation for a running job by ID.
// Returns true if the job was active and cancellation was signaled.
func (r *Runner) Cancel(jobID int64) bool {
	r.mu.Lock()
	rj, ok := r.activeJobs[jobID]
	r.mu.Unlock()
	if !ok {
		return false
	}
	rj.cancel()
	return true
}

// Start launches a tracked job for task, deduplicating concurrent requests for the same task.
// SQLite writes occur outside the runner mutex so concurrent cancels and unrelated jobs never block.
func (r *Runner) Start(
	ctx context.Context,
	task string,
	initialNotes map[string]any,
	run RunFunc,
) (int64, bool, error) {
	var waitCh chan struct{}
	for {
		r.mu.Lock()
		if r.closed {
			r.mu.Unlock()
			return 0, false, context.Canceled
		}
		if existingID, exists := r.activeByTask[task]; exists {
			r.mu.Unlock()
			return existingID, true, nil
		}
		if pending, starting := r.startingTasks[task]; starting {
			r.mu.Unlock()
			select {
			case <-pending:
				continue
			case <-ctx.Done():
				return 0, false, ctx.Err()
			case <-r.bgCtx.Done():
				return 0, false, context.Canceled
			}
		}
		waitCh = make(chan struct{})
		r.startingTasks[task] = waitCh
		r.wg.Add(1)
		r.mu.Unlock()
		break
	}

	releaseStart := func() {
		r.mu.Lock()
		delete(r.startingTasks, task)
		close(waitCh)
		r.mu.Unlock()
	}

	jobID, err := r.store.CreateJob(ctx, task)
	if err != nil {
		releaseStart()
		r.wg.Done()
		return 0, false, err
	}
	if initialNotes != nil {
		_ = r.store.UpdateJob(ctx, jobID, "active", initialNotes, "")
	}

	r.mu.Lock()
	delete(r.startingTasks, task)
	close(waitCh)
	if r.closed {
		r.mu.Unlock()
		r.wg.Done()
		_ = r.store.UpdateJob(ctx, jobID, "failed", nil, "runner closed")
		return 0, false, context.Canceled
	}
	jobCtx, jobCancel := context.WithCancel(r.bgCtx)
	rj := &runningJob{
		id:     jobID,
		task:   task,
		cancel: jobCancel,
	}
	r.activeJobs[jobID] = rj
	r.activeByTask[task] = jobID
	r.mu.Unlock()

	go func() {
		defer r.wg.Done()
		defer func() {
			jobCancel()
			r.mu.Lock()
			if cur, ok := r.activeJobs[jobID]; ok && cur == rj {
				delete(r.activeJobs, jobID)
			}
			if curID, ok := r.activeByTask[task]; ok && curID == jobID {
				delete(r.activeByTask, task)
			}
			r.mu.Unlock()
		}()

		var reportMu sync.Mutex
		var lastReport time.Time
		report := func(notes map[string]any, force bool) {
			if jobCtx.Err() != nil || r.bgCtx.Err() != nil {
				return
			}
			now := time.Now()
			reportMu.Lock()
			if !force && !lastReport.IsZero() && now.Sub(lastReport) < r.progressInterval {
				reportMu.Unlock()
				return
			}
			lastReport = now
			reportMu.Unlock()
			_ = r.store.UpdateJob(r.bgCtx, jobID, "active", notes, "")
		}

		finalNotes, runErr := run(jobCtx, r.bgCtx, report)
		if r.bgCtx.Err() != nil {
			return
		}
		switch {
		case jobCtx.Err() != nil:
			_ = r.store.UpdateJob(r.bgCtx, jobID, "cancelled", finalNotes, "")
		case runErr != nil:
			_ = r.store.UpdateJob(r.bgCtx, jobID, "failed", finalNotes, runErr.Error())
		default:
			_ = r.store.UpdateJob(r.bgCtx, jobID, "finished", finalNotes, "")
		}
	}()

	return jobID, false, nil
}
