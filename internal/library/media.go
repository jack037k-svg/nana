package library

import (
	"context"
	"errors"

	"nana/internal/archive"
	"nana/internal/thumb"
)

// ListArchivePages returns the page metadata list for an active archive and
// opportunistically updates its persisted page count if it drifted.
func (s *Service) ListArchivePages(ctx context.Context, publicID string, force bool) ([]archive.PageMeta, error) {
	rec, err := s.store.GetArchiveRecord(ctx, publicID)
	if err != nil {
		return nil, err
	}
	abs, err := s.root.AbsPath(rec.RelPath)
	if err != nil {
		return nil, err
	}
	if force && s.pool != nil {
		s.pool.Invalidate(abs)
	}
	pageMetas, err := s.pool.ListPages(abs)
	if err != nil {
		return nil, err
	}
	if int64(len(pageMetas)) != rec.PageCount {
		_ = s.store.UpdatePageCount(ctx, publicID, int64(len(pageMetas)))
	}
	return pageMetas, nil
}

// UpdateCoverThumbnail regenerates the cover thumbnail for the requested 1-based page
// and persists the new thumb page/hash. When the selected page format cannot be
// thumbnailed to WebP, any stale cover WebP on disk is removed and ThumbHash is cleared.
func (s *Service) UpdateCoverThumbnail(ctx context.Context, publicID string, page int) error {
	rec, err := s.store.GetArchiveRecord(ctx, publicID)
	if err != nil {
		return err
	}
	abs, err := s.root.AbsPath(rec.RelPath)
	if err != nil {
		return err
	}
	_, hash, err := s.thumbs.EnsureCover(ctx, rec.PublicID, abs, page, true)
	if errors.Is(err, thumb.ErrUnsupportedFormat) {
		s.thumbs.RemoveCover(rec.PublicID)
		hash = ""
	} else if err != nil {
		return err
	}
	return s.store.UpdateThumbnailPage(ctx, rec.PublicID, page, hash)
}
