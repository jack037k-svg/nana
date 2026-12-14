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
			WHERE state IN ('finished', 'failed')
			  AND id NOT IN (
				SELECT id FROM jobs
				WHERE state IN ('finished', 'failed')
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

// GetJob returns a job's status in the format expected by GET /api/minion/{jobid}.
func (s *Store) GetJob(ctx context.Context, jobID int64) (model.JobStatus, error) {
	var st model.JobStatus
	var notesRaw string
	err := s.reader.QueryRowContext(ctx, `
		SELECT task, state, notes_json, error FROM jobs WHERE id = ?
	`, jobID).Scan(&st.Task, &st.State, &notesRaw, &st.Error)
	if errors.Is(err, sql.ErrNoRows) {
		return model.JobStatus{}, ErrNotFound
	}
	if err != nil {
		return model.JobStatus{}, err
	}
	if notesRaw != "" && notesRaw != "{}" {
		var notes map[string]any
		if json.Unmarshal([]byte(notesRaw), &notes) == nil {
			st.Notes = notes
		}
	}
	return st, nil
}
