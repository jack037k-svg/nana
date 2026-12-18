package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	"nana/internal/model"
	"nana/internal/store"
)

type tagListInput struct {
	MinCount          int  `query:"minCount" doc:"Minimum archive count for a tag to be included" default:"1" minimum:"1"`
	IncludeHiddenTags bool `query:"includeHiddenTags" doc:"Include globally hidden tags in the result"`
}

type tagListOutput struct {
	Body []tagStatDTO
}

func (s *Server) listTags(ctx context.Context, in *tagListInput) (*tagListOutput, error) {
	stats, err := s.store.TagStats(ctx, in.MinCount, in.IncludeHiddenTags)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &tagListOutput{}
	out.Body = make([]tagStatDTO, len(stats))
	for i, st := range stats {
		out.Body[i] = tagStatDTO{Namespace: st.Namespace, Text: st.Text, Count: st.Weight, Hidden: st.Hidden}
	}
	return out, nil
}

type tagPreviewsInput struct {
	Body struct {
		Tags              []string `json:"tags" doc:"Tags to preview (first 24 unique values are used)" minItems:"1" maxItems:"100"`
		Limit             int      `json:"limit,omitempty" doc:"Archives per tag (values above 12 are treated as 12)" minimum:"0" maximum:"1000"`
		IncludeHiddenTags bool     `json:"includeHiddenTags,omitempty" doc:"Include globally hidden tags in preview search matching"`
	}
}

type tagPreviewEntryDTO struct {
	Archives []archiveDTO `json:"archives" doc:"Newest archives carrying the tag"`
	Total    int          `json:"total" doc:"Total archives carrying the tag"`
}

type tagPreviewsOutput struct {
	Body struct {
		Previews map[string]tagPreviewEntryDTO `json:"previews" doc:"Preview archives keyed by the requested tag string"`
	}
}

const (
	maxTagPreviewBatch = 24
	maxTagPreviewLimit = 12
)

func (s *Server) tagPreviews(ctx context.Context, in *tagPreviewsInput) (*tagPreviewsOutput, error) {
	limit := in.Body.Limit
	if limit <= 0 || limit > maxTagPreviewLimit {
		limit = maxTagPreviewLimit
	}
	previews := make(map[string]tagPreviewEntryDTO, min(len(in.Body.Tags), maxTagPreviewBatch))
	seen := make(map[string]struct{}, len(in.Body.Tags))
	count := 0
	for _, rawTag := range in.Body.Tags {
		trimmed := strings.TrimSpace(rawTag)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		seen[trimmed] = struct{}{}
		count++
		if count > maxTagPreviewBatch {
			break
		}
		res, err := s.store.Search(ctx, store.SearchParams{
			Filter:            trimmed,
			Start:             0,
			Limit:             limit,
			SortBy:            "date_added",
			Order:             "desc",
			SkipTotalCount:    true,
			IncludeHiddenTags: in.Body.IncludeHiddenTags,
		})
		if err != nil {
			previews[trimmed] = tagPreviewEntryDTO{Archives: []archiveDTO{}, Total: 0}
			continue
		}
		// RecordsFiltered is unset when SkipTotalCount is used by older paths;
		// Search still computes it for non-empty results via the flat query.
		total := res.RecordsFiltered
		var archives []model.Archive = res.Data
		previews[trimmed] = tagPreviewEntryDTO{Archives: toArchiveDTOs(archives), Total: total}
	}
	out := &tagPreviewsOutput{}
	out.Body.Previews = previews
	return out, nil
}

type tagVisibilityInput struct {
	Body struct {
		Hidden    bool     `json:"hidden" doc:"Target visibility: true hides the selected tags, false makes them visible"`
		Tags      []string `json:"tags,omitempty" doc:"Explicit tag list as namespace:text strings" maxItems:"500"`
		Namespace *string  `json:"namespace,omitempty" doc:"Criteria mode: restrict to this namespace (omit for all namespaces)" maxLength:"100"`
		WeightLt  *int     `json:"weightLt,omitempty" doc:"Criteria mode: only tags carried by fewer than this many archives" minimum:"1"`
		WeightGte *int     `json:"weightGte,omitempty" doc:"Criteria mode: only tags carried by at least this many archives" minimum:"1"`
	}
}

type tagVisibilityOutput struct {
	Body struct {
		Updated int `json:"updated" doc:"Number of tags whose visibility changed"`
	}
}

func (s *Server) updateTagVisibility(ctx context.Context, in *tagVisibilityInput) (*tagVisibilityOutput, error) {
	body := in.Body
	hasCriteria := body.Namespace != nil || body.WeightLt != nil || body.WeightGte != nil
	if len(body.Tags) > 0 && hasCriteria {
		return nil, validationProblem("send either tags or criteria fields, not both")
	}

	var parsed []model.Tag
	var criteria *store.TagVisibilityCriteria
	if len(body.Tags) > 0 {
		p, err := parseTagStrings(body.Tags)
		if err != nil {
			return nil, err
		}
		for _, t := range p {
			if strings.EqualFold(strings.TrimSpace(t.Namespace), "date_added") {
				return nil, validationProblem("tag namespace \"date_added\" is reserved")
			}
		}
		parsed = p
	} else {
		if !hasCriteria {
			return nil, validationProblem("at least one of tags, namespace, weightLt, or weightGte is required")
		}
		criteria = &store.TagVisibilityCriteria{}
		if body.Namespace != nil {
			ns := strings.ToLower(strings.TrimSpace(*body.Namespace))
			if ns == "" {
				return nil, validationProblem("namespace must not be empty")
			}
			if ns == "date_added" {
				return nil, validationProblem("tag namespace \"date_added\" is reserved")
			}
			criteria.Namespace = ns
			criteria.HasNamespace = true
		}
		if body.WeightLt != nil {
			if *body.WeightLt < 1 {
				return nil, validationProblem("weightLt must be at least 1")
			}
			criteria.WeightLt = *body.WeightLt
			criteria.HasWeightLt = true
		}
		if body.WeightGte != nil {
			if *body.WeightGte < 1 {
				return nil, validationProblem("weightGte must be at least 1")
			}
			criteria.WeightGte = *body.WeightGte
			criteria.HasWeightGte = true
		}
	}

	updated, err := s.store.SetTagsVisibility(ctx, body.Hidden, parsed, criteria)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &tagVisibilityOutput{}
	out.Body.Updated = updated
	return out, nil
}

type tagMergeInput struct {
	Body struct {
		Sources []string `json:"sources" doc:"Source tags to merge away, as namespace:text strings" minItems:"1" maxItems:"100"`
		Target  string   `json:"target" doc:"Target tag as namespace:text string; created when it does not exist yet" minLength:"1" maxLength:"200"`
	}
}

type tagMergeOutput struct {
	Body struct {
		UpdatedArchives int `json:"updatedArchives" doc:"Number of archives whose tag links changed"`
		MergedTags      int `json:"mergedTags" doc:"Number of source tags merged into the target"`
	}
}

func (s *Server) mergeTags(ctx context.Context, in *tagMergeInput) (*tagMergeOutput, error) {
	sources, err := parseTagStrings(in.Body.Sources)
	if err != nil {
		return nil, err
	}
	targetParsed, err := parseTagStrings([]string{in.Body.Target})
	if err != nil {
		return nil, err
	}
	if len(targetParsed) != 1 {
		return nil, validationProblem("invalid target tag")
	}
	target := targetParsed[0]
	if strings.EqualFold(strings.TrimSpace(target.Namespace), "date_added") {
		return nil, validationProblem("tag namespace \"date_added\" is reserved")
	}
	for _, src := range sources {
		if strings.EqualFold(strings.TrimSpace(src.Namespace), "date_added") {
			return nil, validationProblem("tag namespace \"date_added\" is reserved")
		}
	}

	res, err := s.store.MergeTags(ctx, sources, target)
	if err != nil {
		return nil, storeProblem(err, "")
	}
	out := &tagMergeOutput{}
	out.Body.UpdatedArchives = res.UpdatedArchives
	out.Body.MergedTags = res.MergedTags
	return out, nil
}

func (s *Server) registerTags(api huma.API) {
	huma.Register(api, huma.Operation{
		OperationID: "listTags",
		Method:      http.MethodGet,
		Path:        "/tags",
		Summary:     "List tags with archive counts",
		Tags:        []string{"Tags"},
		Description: "List tags with the number of archives carrying each tag.",
	}, s.listTags)

	huma.Register(api, huma.Operation{
		OperationID:  "getTagPreviews",
		Method:       http.MethodPost,
		Path:         "/tags/previews",
		Summary:      "Preview newest archives per tag (UI convenience endpoint)",
		Tags:         []string{"Tags"},
		Description:  "Return the newest archives for each requested tag (first 24 unique tags). Convenience endpoint for the UI.",
		MaxBodyBytes: 256 << 10,
	}, s.tagPreviews)

	huma.Register(api, huma.Operation{
		OperationID:  "updateTagVisibility",
		Method:       http.MethodPost,
		Path:         "/tags/visibility",
		Summary:      "Set global tag visibility",
		Tags:         []string{"Tags"},
		Description:  "Hide or unhide tags globally. Select tags either by an explicit namespace:text list or by criteria (namespace and archive-count weight bounds) computed server-side. The date_added namespace is reserved and cannot be changed. Hidden tags are excluded from default search matching and tag lists but their data is preserved.",
		MaxBodyBytes: 256 << 10,
	}, s.updateTagVisibility)

	huma.Register(api, huma.Operation{
		OperationID:  "mergeTags",
		Method:       http.MethodPost,
		Path:         "/tags/merge",
		Summary:      "Permanently merge tags into a target tag",
		Tags:         []string{"Tags"},
		Description:  "Merge source tags into a target tag permanently: existing archives are re-linked to the target and a persistent alias mapping makes future tagger/rule/manual writes of the source names resolve to the target. The target is created when it does not exist yet (rename, including across namespaces). The date_added namespace is reserved. This operation is irreversible.",
		MaxBodyBytes: 256 << 10,
	}, s.mergeTags)
}
