package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// GetAppSetting retrieves a stored application setting by key from the reader pool.
// Returns ("", false, nil) when the key does not exist.
func (s *Store) GetAppSetting(ctx context.Context, key string) (string, bool, error) {
	if key == "" {
		return "", false, fmt.Errorf("%w: setting key is required", ErrInvalidInput)
	}
	var value string
	err := s.reader.QueryRowContext(ctx, `SELECT value FROM app_settings WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("store: get app_setting %q: %w", key, err)
	}
	return value, true, nil
}

// SetAppSetting inserts or updates an application setting by key on the writer connection.
func (s *Store) SetAppSetting(ctx context.Context, key, value string) error {
	if key == "" {
		return fmt.Errorf("%w: setting key is required", ErrInvalidInput)
	}
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	if _, err := s.writer.ExecContext(
		ctx,
		`INSERT INTO app_settings (key, value) VALUES (?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		key,
		value,
	); err != nil {
		return fmt.Errorf("store: set app_setting %q: %w", key, err)
	}
	return nil
}
