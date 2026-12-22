package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"runtime/debug"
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
	logger           *slog.Logger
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
		logger:           slog.Default(),
		progressInterval: defaultProgressInterval,
		activeJobs:       make(map[int64]*runningJob),
		activeByTask:     make(map[string]int64),
		startingTasks:    make(map[string]chan struct{}),
		bgCtx:            bgCtx,
		bgCancel:         bgCancel,
	}
}

// SetLogger overrides the logger used for job failure and persistence warnings.
func (r *Runner) SetLogger(logger *slog.Logger) {
	if logger == nil {
		return
	}
	r.mu.Lock()
	r.logger = logger
	r.mu.Unlock()
}

func (r *Runner) updateJobLogged(ctx context.Context, jobID int64, state string, notes map[string]any, errMsg string) {
	if err := r.store.UpdateJob(ctx, jobID, state, notes, errMsg); err != nil {
		r.mu.Lock()
		log := r.logger
		r.mu.Unlock()
		log.Warn("failed to update job state", "jobId", jobID, "state", state, "error", err)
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
		r.updateJobLogged(ctx, jobID, "active", initialNotes, "")
	}

	r.mu.Lock()
	delete(r.startingTasks, task)
	close(waitCh)
	if r.closed {
		r.mu.Unlock()
		failCtx, failCancel := context.WithTimeout(context.Background(), 2*time.Second)
		r.updateJobLogged(failCtx, jobID, "failed", nil, "runner closed")
		failCancel()
		r.wg.Done()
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
		defer func() {
			if rec := recover(); rec != nil {
				r.mu.Lock()
				log := r.logger
				r.mu.Unlock()
				log.Error("background job panicked", "jobId", jobID, "task", task, "panic", rec, "stack", string(debug.Stack()))
				failCtx, failCancel := context.WithTimeout(context.Background(), 2*time.Second)
				r.updateJobLogged(failCtx, jobID, "failed", nil, fmt.Sprintf("panic: %v", rec))
				failCancel()
			}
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
			r.updateJobLogged(r.bgCtx, jobID, "active", notes, "")
		}

		finalNotes, runErr := run(jobCtx, r.bgCtx, report)
		if r.bgCtx.Err() != nil {
			cancelCtx, cancelDone := context.WithTimeout(context.Background(), 2*time.Second)
			r.updateJobLogged(cancelCtx, jobID, "cancelled", finalNotes, "")
			cancelDone()
			return
		}
		switch {
		case jobCtx.Err() != nil:
			r.updateJobLogged(r.bgCtx, jobID, "cancelled", finalNotes, "")
		case runErr != nil:
			r.updateJobLogged(r.bgCtx, jobID, "failed", finalNotes, runErr.Error())
		default:
			r.updateJobLogged(r.bgCtx, jobID, "finished", finalNotes, "")
		}
	}()

	return jobID, false, nil
}
