package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"nana/internal/model"
)

const maxRetainedFinishedJobs = 200

// CreateJob inserts a new background job, prunes old finished/failed jobs, and returns its ID.
func (s *Store) CreateJob(ctx context.Context, task string) (int64, error) {
	var jobID int64
	now := time.Now().Unix()
	err := s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			INSERT INTO jobs (task, state, notes_json, error, created_at, updated_at)
			VALUES (?, 'active', '{}', '', ?, ?)
		`, task, now, now)
		if err != nil {
			return err
		}
		jobID, err = res.LastInsertId()
		if err != nil {
			return err
		}
		_, _ = tx.ExecContext(ctx, `
			DELETE FROM jobs
			WHERE state IN ('finished', 'failed', 'cancelled')
			  AND id NOT IN (
				SELECT id FROM jobs
				WHERE state IN ('finished', 'failed', 'cancelled')
				ORDER BY id DESC
				LIMIT ?
			  )
		`, maxRetainedFinishedJobs)
		return nil
	})
	return jobID, err
}

// UpdateJob updates the state, optional notes, and error message of a job.
func (s *Store) UpdateJob(ctx context.Context, jobID int64, state string, notes map[string]any, errMsg string) error {
	notesJSON := "{}"
	if notes != nil {
		if b, err := json.Marshal(notes); err == nil {
			notesJSON = string(b)
		}
	}
	return s.withWriteTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			UPDATE jobs SET state = ?, notes_json = ?, error = ?, updated_at = ? WHERE id = ?
		`, state, notesJSON, errMsg, time.Now().Unix(), jobID)
		return err
	})
}

// FailStaleActiveJobs marks any jobs left in active/inactive state from a prior process as failed.
func (s *Store) FailStaleActiveJobs(ctx context.Context, reason string) (int64, error) {
	if reason == "" {
		reason = "interrupted by server restart"
	}
	var affected int64
	err := s.withWriteTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE jobs
			SET state = 'failed', error = ?, updated_at = ?
			WHERE state IN ('active', 'inactive')
		`, reason, time.Now().Unix())
		if err != nil {
			return err
		}
		affected, _ = res.RowsAffected()
		return nil
	})
	return affected, err
}

func decodeJobNotes(notesRaw string) map[string]any {
	if notesRaw == "" || notesRaw == "{}" {
		return nil
	}
	var notes map[string]any
	if json.Unmarshal([]byte(notesRaw), &notes) == nil {
		return notes
	}
	return nil
}

// GetJob returns a job's status by ID.
func (s *Store) GetJob(ctx context.Context, jobID int64) (model.JobStatus, error) {
	var st model.JobStatus
	var notesRaw string
	err := s.reader.QueryRowContext(ctx, `
		SELECT id, task, state, notes_json, error, created_at, updated_at FROM jobs WHERE id = ?
	`, jobID).Scan(&st.ID, &st.Task, &st.State, &notesRaw, &st.Error, &st.CreatedAt, &st.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return model.JobStatus{}, ErrNotFound
	}
	if err != nil {
		return model.JobStatus{}, err
	}
	st.Notes = decodeJobNotes(notesRaw)
	return st, nil
}

// CountJobs returns the total number of retained jobs.
func (s *Store) CountJobs(ctx context.Context) (int, error) {
	var n int
	err := s.reader.QueryRowContext(ctx, `SELECT COUNT(*) FROM jobs`).Scan(&n)
	if err != nil {
		return 0, err
	}
	return n, nil
}

// ListJobs returns recent jobs ordered newest first.
func (s *Store) ListJobs(ctx context.Context, limit int) ([]model.JobStatus, error) {
	items, _, err := s.ListJobsPage(ctx, 0, limit)
	return items, err
}

// ListJobsPage returns a page of jobs ordered newest first and the total retained job count
// inside a single read transaction.
func (s *Store) ListJobsPage(ctx context.Context, offset, limit int) ([]model.JobStatus, int, error) {
	if offset < 0 {
		offset = 0
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > maxRetainedFinishedJobs {
		limit = maxRetainedFinishedJobs
	}

	var out []model.JobStatus
	var total int
	err := s.withReadTx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM jobs`).Scan(&total); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `
			SELECT id, task, state, notes_json, error, created_at, updated_at
			FROM jobs
			ORDER BY id DESC
			LIMIT ? OFFSET ?
		`, limit, offset)
		if err != nil {
			return err
		}
		defer rows.Close()

		out = make([]model.JobStatus, 0)
		for rows.Next() {
			var st model.JobStatus
			var notesRaw string
			if err := rows.Scan(&st.ID, &st.Task, &st.State, &notesRaw, &st.Error, &st.CreatedAt, &st.UpdatedAt); err != nil {
				return err
			}
			st.Notes = decodeJobNotes(notesRaw)
			out = append(out, st)
		}
		return rows.Err()
	})
	if err != nil {
		return nil, 0, err
	}
	return out, total, nil
}
