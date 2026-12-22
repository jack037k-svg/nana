package api

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"

	"github.com/danielgtaylor/huma/v2"

	"nana/internal/store"
)

// Problem is nana's RFC 9457 error body with a stable machine-readable code.
type Problem struct {
	huma.ErrorModel
	Code string `json:"code" doc:"Stable machine-readable error code"`
}

// problemCodes lists every code that can appear in Problem.Code (kept in spec via injection).
var problemCodes = []any{
	"validation_failed", "invalid_request", "not_found", "archive_not_found",
	"job_not_found", "job_not_running", "conflict", "unsupported_media_type",
	"payload_too_large", "internal_error",
}

func defaultCodeForStatus(status int) string {
	switch status {
	case http.StatusBadRequest:
		return "invalid_request"
	case http.StatusNotFound:
		return "not_found"
	case http.StatusConflict:
		return "conflict"
	case http.StatusRequestEntityTooLarge:
		return "payload_too_large"
	case http.StatusUnsupportedMediaType:
		return "unsupported_media_type"
	case http.StatusUnprocessableEntity:
		return "validation_failed"
	case http.StatusInternalServerError:
		return "internal_error"
	default:
		return "invalid_request"
	}
}

func newProblem(status int, code, msg string, errs ...error) *Problem {
	p := &Problem{
		ErrorModel: huma.ErrorModel{
			Type:   "about:blank",
			Title:  http.StatusText(status),
			Status: status,
			Detail: msg,
		},
		Code: code,
	}
	for _, e := range errs {
		if e == nil {
			continue
		}
		p.Add(e)
	}
	return p
}

var problemFactoryOnce sync.Once

// installProblemFactory points Huma's framework errors (validation, etc.) at Problem.
// Safe to call multiple times across server instances and tests.
func installProblemFactory() {
	problemFactoryOnce.Do(func() {
		huma.NewError = func(status int, msg string, errs ...error) huma.StatusError {
			return newProblem(status, defaultCodeForStatus(status), msg, errs...)
		}
	})
}

func problemErr(status int, code, msg string) error {
	return newProblem(status, code, msg)
}

func validationProblem(msg string) error {
	return newProblem(http.StatusBadRequest, "invalid_request", msg)
}

func notFoundDetail(code string) string {
	switch code {
	case "archive_not_found":
		return "archive not found"
	case "job_not_found":
		return "job not found"
	default:
		return "not found"
	}
}

// storeProblem maps store errors to problems. notFoundCode lets handlers use
// a resource-specific code (e.g. archive_not_found) for 404s.
func storeProblem(err error, notFoundCode string) error {
	if errors.Is(err, store.ErrNotFound) {
		if notFoundCode == "" {
			notFoundCode = "not_found"
		}
		return newProblem(http.StatusNotFound, notFoundCode, notFoundDetail(notFoundCode))
	}
	if errors.Is(err, store.ErrInvalidInput) {
		detail := strings.TrimSpace(strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
		if detail == "" {
			detail = err.Error()
		}
		return newProblem(http.StatusBadRequest, "invalid_request", detail)
	}
	slog.Error("api internal error", "error", err)
	return newProblem(http.StatusInternalServerError, "internal_error", "internal server error")
}

func serverProblem(err error) error {
	slog.Error("api internal error", "error", err)
	return newProblem(http.StatusInternalServerError, "internal_error", "internal server error")
}
