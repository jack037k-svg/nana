package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"nana/internal/archive"
	"nana/internal/config"
	"nana/internal/metadata"
	"nana/internal/model"
)

type multiStringFlag []string

func (m *multiStringFlag) String() string {
	return strings.Join(*m, ", ")
}

func (m *multiStringFlag) Set(v string) error {
	*m = append(*m, v)
	return nil
}

func runTestRules(args []string, cfg config.Config, out io.Writer) error {
	if out == nil {
		out = os.Stdout
	}
	flags := flag.NewFlagSet("test-rules", flag.ContinueOnError)
	flags.SetOutput(out)
	rulesPath := flags.String("rules", cfg.RulesPath, "Path to rules.json (empty uses built-in defaults)")
	contentDir := flags.String("content", "", "Optional content directory to dry-run against real archive files")
	limit := flags.Int("limit", 0, "Max number of files to print when using --content (0 = unlimited)")
	var samplePaths multiStringFlag
	flags.Var(&samplePaths, "path", "Relative path to dry-run (repeatable)")

	if err := flags.Parse(args); err != nil {
		return err
	}
	samplePaths = append(samplePaths, flags.Args()...)

	rulesCfg, err := metadata.LoadConfigFromFile(*rulesPath)
	if err != nil {
		return err
	}
	ext, err := metadata.NewExtractor(rulesCfg)
	if err != nil {
		return err
	}

	sourceLabel := *rulesPath
	if strings.TrimSpace(sourceLabel) == "" {
		sourceLabel = "<built-in defaults>"
	}
	fmt.Fprintf(out, "Validated rules: %s\n", sourceLabel)

	dryRunMode := len(samplePaths) > 0 || strings.TrimSpace(*contentDir) != ""
	if dryRunMode {
		for _, p := range samplePaths {
			res := ext.Extract(p)
			fmt.Fprintf(out, "PATH:  %s\n  TITLE: %s\n  TAGS:  %s\n", p, res.Title, formatTagsOrNone(res.Tags))
		}
		if dir := strings.TrimSpace(*contentDir); dir != "" {
			count := 0
			walkErr := archive.WalkContentDir(context.Background(), dir, func(item archive.DiscoveredItem) error {
				res := ext.Extract(item.RelPath)
				fmt.Fprintf(out, "PATH:  %s\n  TITLE: %s\n  TAGS:  %s\n", item.RelPath, res.Title, formatTagsOrNone(res.Tags))
				count++
				if *limit > 0 && count >= *limit {
					return filepath.SkipAll
				}
				return nil
			}, func(p string, err error) {
				fmt.Fprintf(os.Stderr, "warning: walk error at %s: %v\n", p, err)
			})
			if walkErr != nil {
				return fmt.Errorf("walk content dir %q: %w", dir, walkErr)
			}
			fmt.Fprintf(out, "Dry-run checked %d archive(s) in %s\n", count, dir)
		}
		return nil
	}

	if len(rulesCfg.TestCases) == 0 {
		fmt.Fprintln(out, "OK: 0 embedded testCases (use --path or --content for dry-run)")
		return nil
	}

	results := ext.RunTestCases(rulesCfg.TestCases)
	failed := 0
	for _, r := range results {
		if r.Passed {
			fmt.Fprintf(out, "[PASS] #%d %s -> title=%q tags=[%s]\n", r.Index+1, r.Path, r.GotTitle, strings.Join(r.GotTags, ", "))
			continue
		}
		failed++
		fmt.Fprintf(out, "[FAIL] #%d %s\n", r.Index+1, r.Path)
		if r.TitleError {
			fmt.Fprintf(out, "  title: got %q, want %q\n", r.GotTitle, r.WantTitle)
		}
		if len(r.MissingTags) > 0 {
			fmt.Fprintf(out, "  missing tags: %s\n", strings.Join(r.MissingTags, ", "))
		}
		if len(r.ExtraTags) > 0 {
			fmt.Fprintf(out, "  extra tags:   %s\n", strings.Join(r.ExtraTags, ", "))
		}
	}
	passed := len(results) - failed
	fmt.Fprintf(out, "Summary: %d/%d passed\n", passed, len(results))
	if failed > 0 {
		return fmt.Errorf("%d test case(s) failed", failed)
	}
	return nil
}

func formatTagsOrNone(tags []model.Tag) string {
	if len(tags) == 0 {
		return "(none)"
	}
	return model.FormatTagsRaw(tags)
}
