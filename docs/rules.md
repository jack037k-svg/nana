# `rules.json` Specification (Path-Based Automatic Metadata Extraction)

This document is the complete specification for `rules.json`, which `nana` uses to automatically extract **titles** and **auto-tags** from relative CBZ / ZIP file paths. Both humans and AI agents can use this as the primary reference to author and validate a `rules.json` tailored to any folder hierarchy or file naming convention.

> **Implementation Reference**: [internal/metadata/rules.go](../internal/metadata/rules.go) / [rules.example.json](../rules.example.json)

---

## 1. Loading & Application Behavior

### File Loading Priority
1. If the `NANA_RULES_PATH` environment variable is set, `nana` loads that JSON file.
2. Otherwise, if `<NANA_DATA_DIR>/rules.json` exists, `nana` loads it automatically.
3. If neither exists, `nana` falls back to its built-in default rules (equivalent to "Pattern A" below).

### Important Rules
- **Full Replacement (Not Merged)**: Providing a `rules.json` completely replaces the built-in defaults—nothing is inherited. For example, omitting `stripBracketsFromTitle` defaults it to `false`.
- **Startup Validation**: If `rules.json` contains JSON syntax errors, unknown fields, invalid regular expressions, or invalid option combinations (such as `target: "relpath"` with `stripFromTitle: true`, or `noTag: false` without a capture group), the `nana` server refuses to start. Validate ahead of time using `nana test-rules --rules <path>`.
- **When Changes Take Effect**:
  - Applying changes to `rules.json` requires **restarting the server** (there is no hot reload).
  - After restart, newly added or modified archives automatically use the updated rules.
  - To bulk-apply updated rules to existing archives, run **Settings → Reapply Path Rules** in the Web UI or call `POST /api/v1/library/reapply-rules`.

---

## 2. JSON Schema

### Top-Level Structure

| Field | Type | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `$schema` | `string` | Optional | `""` | Optional JSON Schema URI for editor autocompletion |
| `stripBracketsFromTitle` | `boolean` | Optional | `false` | Whether to strip a leading `(...)` and all `[...]` blocks from the final working title (for fine-grained control, `regexRules[].stripFromTitle` is recommended) |
| `pathSegments` | `PathSegmentRule[]` | Optional | `[]` | Rules that extract tags from directory segments (folder names) |
| `regexRules` | `RegexRule[]` | Optional | `[]` | Regular-expression rules that extract tags and/or strip tokens from the filename, working title, or full relative path |
| `defaultTags` | `string[]` | Optional | `[]` | Fixed tags unconditionally applied to every archive |
| `testCases` | `RuleTestCase[]` | Optional | `[]` | Expected test cases automatically verified by `nana test-rules` (ignored during normal server operation) |

### `PathSegmentRule` (elements of `pathSegments`)

| Field | Type | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `index` | `integer` | Required | `0` | Index into the directory array. `0` or greater counts from the root; negative values count from the end (immediate parent folder = `-1`) |
| `namespace` | `string` | Optional | `""` | Tag namespace to assign (empty string creates a namespace-less tag) |
| `ignore` | `string[]` | Optional | `[]` | Folder names to ignore (trimmed, case-insensitive exact match) |

### `RegexRule` (elements of `regexRules`)

| Field | Type | Required | Default | Description |
| :--- | :--- | :---: | :--- | :--- |
| `name` | `string` | Optional | `""` | Rule identifier shown in compilation/validation error logs |
| `target` | `string` | Optional | `"filename"` (*) | Match input: `"filename"` (original filename without extension), `"title"` (working title after previous `stripFromTitle` rules), or `"relpath"` (full relative path including extension). (*) Defaults to `"title"` when omitted and `stripFromTitle: true` |
| `pattern` | `string` | Required | — | **Go RE2 regular expression**. Must contain at least one capture group `(...)` when `noTag: false` |
| `namespace` | `string` | Optional | `""` | Namespace assigned to **capture group 1** when `groups` is omitted or empty |
| `groups` | `Record<string, string>` | Optional | `{}` | Map of capture group numbers (`"1"`, `"2"`, ...) to namespaces. When non-empty, `namespace` is ignored |
| `onlyIfMissing` | `string[]` | Optional | `[]` | Skip this rule if **any** listed namespace has already been extracted by an earlier rule |
| `stripFromTitle` | `boolean` | Optional | `false` | Remove the matched substring from the working title (`target: "title"` only). Automatically skipped if removal would leave an empty string |
| `keepTitleIf` | `string` | Optional | `""` | **Go RE2 regular expression** used with `stripFromTitle: true`. If the trimmed remainder after stripping matches this pattern, tags are still extracted but the title is left unchanged |
| `noTag` | `boolean` | Optional | `false` | When `true`, emits no tags and only strips from the title (requires `stripFromTitle: true`; cannot be combined with `namespace` or `groups`) |

### `RuleTestCase` (elements of `testCases`)

| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `path` | `string` | Required | Relative path under test (e.g., `"comics/Author One/2024-10 Part 10.cbz"`) |
| `title` | `string` | Optional | Expected title (exact match; omit to verify tags only) |
| `tags` | `string[]` | Required | Expected auto-tags (order-independent; any missing or extra tag fails the case) |

### JSON Schema (Draft 2020-12)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "nana rules.json",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "$schema": { "type": "string" },
    "stripBracketsFromTitle": {
      "type": "boolean",
      "default": false
    },
    "pathSegments": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["index"],
        "properties": {
          "index": { "type": "integer" },
          "namespace": { "type": "string" },
          "ignore": {
            "type": "array",
            "items": { "type": "string" }
          }
        }
      }
    },
    "regexRules": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["pattern"],
        "properties": {
          "name": { "type": "string" },
          "target": {
            "type": "string",
            "enum": ["filename", "title", "relpath"],
            "default": "filename"
          },
          "pattern": { "type": "string", "minLength": 1 },
          "namespace": { "type": "string" },
          "groups": {
            "type": "object",
            "additionalProperties": { "type": "string" }
          },
          "onlyIfMissing": {
            "type": "array",
            "items": { "type": "string" }
          },
          "stripFromTitle": { "type": "boolean", "default": false },
          "keepTitleIf": { "type": "string" },
          "noTag": { "type": "boolean", "default": false }
        }
      }
    },
    "defaultTags": {
      "type": "array",
      "items": { "type": "string" }
    },
    "testCases": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["path", "tags"],
        "properties": {
          "path": { "type": "string", "minLength": 1 },
          "title": { "type": "string" },
          "tags": {
            "type": "array",
            "items": { "type": "string" }
          }
        }
      }
    }
  }
}
```

---

## 3. Input Normalization & Evaluation Pipeline

When a path relative to `NANA_CONTENT_DIR` is passed in, `nana` preprocesses it as follows:

- Path separators are always normalized to `/` regardless of OS, and leading `/` characters are stripped.
- Example: with `NANA_CONTENT_DIR=/content` and file `/content/doujinshi/minazuki/(C108) [Atelier (Minazuki)] Artwork.cbz`:
  - `slashPath` (input for `target: "relpath"`): `doujinshi/minazuki/(C108) [Atelier (Minazuki)] Artwork.cbz`
  - `dirs` (input array for `pathSegments`): `["doujinshi", "minazuki"]`
  - `stem` (input for `target: "filename"`, extension removed only for supported archive extensions `.cbz` / `.zip`): `(C108) [Atelier (Minazuki)] Artwork`
  - **Image folders**: Directory-based archives preserve their full folder name as `stem` (e.g., `Vol. 1.5` is not truncated at `.5`).
- For a file directly in the content root (e.g., `Artwork.cbz`), `dirs` is an empty array `[]`.

### Evaluation Order (Strictly Top-to-Bottom)

1. **`pathSegments`** evaluated in array order
2. **`regexRules`** evaluated in array order (`workingTitle` starts as `stem`; rules with `target: "title"` + `stripFromTitle: true` progressively trim `workingTitle` and pass it to subsequent rules)
3. **`defaultTags`** evaluated in array order
4. **`stripBracketsFromTitle`**: if `true`, runs an additional bracket-stripping pass on the remaining `workingTitle` to produce the final `Title`

---

## 4. Detailed Feature Behavior & Caveats

### 4.1 `pathSegments`

- Index resolution:
  - `index >= 0`: `dirs[index]` (`0`, `1`, `2`, ... from the top)
  - `index < 0`: `dirs[len(dirs) + index]` (`-1` is the immediate parent folder, `-2` is one level above, ...)
- Out-of-range indices (e.g., `index: 2` or `-2` on a 1-level path, or root-level files) are silently skipped without error.
- Multiple rules may reference the same folder depth; duplicate `(namespace, text)` tags are deduplicated.
- `ignore` uses `strings.EqualFold` for **case-insensitive exact matching** (no substring or wildcard matching).

Example: for `dirs = ["manga", "fantasy", "Haru Sakurai"]` (`len = 3`):

| `index` | Extracted Value |
| :---: | :--- |
| `0` | `"manga"` |
| `1` | `"fantasy"` |
| `2` | `"Haru Sakurai"` |
| `-1` | `"Haru Sakurai"` (immediate parent) |
| `-2` | `"fantasy"` |
| `-3` | `"manga"` |
| `3` / `-4` | Skipped (out of range) |

### 4.2 `regexRules`

#### Regex Engine: Go Standard `regexp` (RE2)
**The following syntax is NOT supported in RE2 and causes a startup error:**
- Lookahead `(?=...)` / negative lookahead `(?!...)`
- Lookbehind `(?<=...)` / negative lookbehind `(?<!...)`
- Backreferences `\1`, `\2`
- Possessive quantifiers `++`, `*+` / atomic groups `(?>...)`

**Commonly supported syntax:**
- Capturing groups `(...)` and non-capturing groups `(?:...)`
- Non-greedy quantifiers `*?`, `+?`, `??`
- Flags such as `(?i)` (case-insensitive)
- Unicode character classes `\p{Han}`, `\p{Hiragana}`, `\p{Katakana}`, `\p{L}`, `\p{N}`, etc.

#### Single First Match Only (`FindStringSubmatch`)
- Each `RegexRule` extracts **only the first match** in its target string (not `FindAll`).
- To extract multiple bracketed/parenthesized blocks from the same filename, either:
  - Split them into separate rules per pattern (e.g., dedicated rules for language, event, artist), or
  - Use multiple capture groups (`"1"`, `"2"`, ...) with `groups` in one expression.

#### Sequential Title Cleanup with `stripFromTitle`, `keepTitleIf`, and `noTag`
- **`target: "title"` + `stripFromTitle: true`**: Removes the matched range from the working title, collapses consecutive whitespace, and trims leading/trailing spaces. The next `target: "title"` rule runs on the updated title, so compound filenames like `[CreatorA] 2025-10 Skyline` cleanly chain: strip `[CreatorA]` → strip now-leading `2025-10` → `Skyline`.
- **Empty-Title Protection & `keepTitleIf`**:
  - If stripping would produce an empty string (e.g., stripping the date from `2024-04-18`), tags are still emitted and the title is automatically preserved.
  - Adding `keepTitleIf` with a non-title remainder regex (e.g., `(?i)^((part|vol\.?|ch\.?|#)\s*\d+|\d+)$`) preserves titles like `2024-10 Part 10` (where stripping the date would leave only `Part 10`) while still attaching `date:2024-10`.
- **`noTag: true` (Noise-Stripping Rules)**:
  - Use `noTag: true` + `stripFromTitle: true` for tokens you want removed from the title without creating tags (such as trailing page counts like `[120P]`). Placing `trailing-page-count` first prevents it from interfering with downstream `[artist]` rules or `keepTitleIf`.
- **Validation Constraints**:
  - `stripFromTitle: true` is only valid with `target: "title"` (or omitted `target`). Combining it with `"relpath"` or explicit `"filename"` fails at startup.
  - `keepTitleIf` requires `stripFromTitle: true`.
  - `noTag: true` requires `stripFromTitle: true` and cannot be combined with `namespace` or `groups`.

#### `namespace` vs. `groups`
- **`namespace` only (no `groups`)**: Assigns capture group `1` (the first `(...)`) to `namespace`. A pattern with `noTag: false` and zero capture groups fails validation.
- **`groups` specified**: Maps group numbers `"1"`, `"2"`, ... (1 through the number of capture groups in the pattern) to namespaces.
  - `"0"` or out-of-range group numbers fail validation. Always wrap extracted text in `(...)` and use `"1"` or higher.
  - If `groups` contains at least one entry, `namespace` on the same rule is ignored.
  - Optional groups `(?:...)?` that do not match (`""`) are safely skipped.

#### `onlyIfMissing`
- Skips the rule if **any** namespace in the array (compared case-insensitively) has already received a tag from an earlier `pathSegments` or `regexRules` entry.
- Ideal for placing high-priority specific rules first and fallback rules later.
- **Note**: Tags with an empty namespace (`""`) are not tracked for `onlyIfMissing`.

### 4.3 `defaultTags`

- Each entry is parsed as `"namespace:text"` or `"text"`.
- A prefix before `:` is treated as a namespace only when it matches **`^[a-zA-Z_][a-zA-Z0-9_-]*$`** and the text after `:` is non-empty; otherwise the entire string becomes a namespace-less tag.
- Example: `["language:japanese", "archive"]` adds `language:japanese` and namespace-less `archive` to every archive.

### 4.4 `stripBracketsFromTitle`

When `true`, the following hardcoded steps run on the working title to determine the final `Title`:

1. Remove one leading `(...)`: `^\s*\([^()]+\)\s*` → `""`
2. Remove all `[...]` blocks: `\s*\[[^\[\]]+\]\s*` → `" "`
3. Collapse consecutive spaces and trim: `\s{2,}` → `" "`
4. If the result is empty, fall back safely to the original `stem`

**Notes:**
- These patterns are fixed. Trailing `(Vol. 1)`, mid-title `(Summer)`, and full-width brackets `【...】` / `（...）` are not removed. For fine-grained control over dates, `[120P]`, etc., set `stripBracketsFromTitle: false` and use `regexRules` with `stripFromTitle: true`.
- **Automatic Title Updates & Protection (`title_source`)**:
  - Newly indexed archives start with `title_source = 'auto'`, allowing rescans, file moves, and `reapply-rules` to update titles automatically when rules change.
  - If a user manually edits the title to a different string in the Web UI (or imports a custom title via LANraragi migration), `title_source` switches to `'manual'` and will never be overwritten by rescans or `reapply-rules` (editing only tags keeps `title_source = 'auto'`).

---

## 5. Tag Normalization, UI Integration & DB Protection

### Normalization & Deduplication
- `namespace` is lowercased and trimmed. Recommended format: **`^[a-zA-Z_][a-zA-Z0-9_-]*$`** (lowercase ASCII letters, digits, `_`, `-`, starting with a letter or `_`).
- `text` is trimmed while preserving original casing.
- Within a single archive, duplicate `(lowercase(namespace), lowercase(text))` tags are deduplicated (keeping the first occurrence).

### Namespaces with Special Meaning in `nana`

You can use any custom namespace, but the following standard namespaces unlock dedicated UI features and labels:

| Namespace | UI Label | Special Behavior |
| :--- | :--- | :--- |
| `category` | Category | Dedicated display label for top-level categories |
| `artist` | Artist | Powers the home "Random Artists" shelves and the Artists page; prioritized first in tag lists |
| `group` | Group / Circle | Prioritized near the top of tag lists |
| `parody` | Parody | Prioritized near the top of tag lists |
| `series` | Series | Prioritized near the top of tag lists |
| `character` | Character | Prioritized near the top of tag lists |
| `language` | Language | Prioritized near the top of tag lists |
| `female` / `male` | Tag (female) / Tag (male) | Dedicated display labels |
| `source` | Source | Dedicated display label |
| `date_added` | Date Added | **Automatically set to Unix seconds on initial scan** and formatted as `YYYY/MM/DD` in the UI; usually no rule needed |

> **Note (`untaggedonly` filter)**: Archives that have no tags other than `date_added`, `source`, `artist`, and `language` are treated as "Untagged".

### Tag Provenance, Hidden Tags & Aliases (`auto` / `manual` / `tagger` / `suppressed`)
- Every link in `archive_tags` records a `source` value with precedence **`manual` > `suppressed` > `tagger` > `auto`**:
  - `auto`: Tags extracted by `rules.json`.
  - `manual`: Tags added by the user in the UI or imported from metadata backups.
  - `tagger`: Tags reconciled from external taggers. Newly created `tagger`-only tags default to **globally hidden** (`is_hidden = 1`) until explicitly shown in the Tags UI.
  - `suppressed`: Auto or tagger tags explicitly removed by the user.
- When you modify rules and run `reapply-rules`:
  - Old `auto` tags no longer produced by the new rules are removed.
  - Newly matched tags are added as `auto`.
  - **`manual`, `tagger`, `suppressed`, and reserved `date_added` tags are never overwritten or restored.**
- **Global Hidden Tags (`is_hidden`)**: Hidden tags are excluded from default display and replacement edits until toggled back to visible individually or via bulk visibility rules (reserved `date_added` tags cannot be hidden).
- **Tag Merge Aliases (`tag_aliases`)**: Merging or bulk-converting tags rewrites existing assignments (resolving collisions by `manual > suppressed > tagger > auto`) and records permanent aliases so future scans, rule applications, and taggers map the old name to the target tag.

---

## 6. AI Agent Authoring Checklist

When an AI agent generates `rules.json` from a user's folder layout and filename examples, follow these rules:

1. **Collect 3–10 sample relative paths first** (relative to `NANA_CONTENT_DIR`, including depth variations and edge-case filenames).
2. **Remember full replacement**: If built-in doujinshi parsing should still apply, explicitly include those `regexRules` and/or `stripBracketsFromTitle: true`.
3. **Stay strictly RE2-compatible**: Never use `(?=...)`, `(?!...)`, `(?<=...)`, `(?<!...)`, or `\1`. Express exclusions via negated character classes `[^...]`, rule ordering, and `onlyIfMissing`.
4. **Double-escape backslashes in JSON**: Write regex tokens `\(` `\[` `\s` `\d` as `"\\("` `"\\["` `"\\s"` `"\\d"` inside JSON strings.
5. **Never use `"0"` in `groups`**: Always capture extracted values with `(...)` and map `"1"` or higher.
6. **Design for one match per rule**: To capture multiple bracketed/parenthesized blocks from one filename, write separate targeted rules or multiple capture groups in one regex.
7. **Leverage ordering between `pathSegments` and `regexRules`**: `pathSegments` always runs first, so filename rules can use `onlyIfMissing` to defer to folder tags. Conversely, to **prefer filename tags and fall back to the parent folder**, omit the parent folder from `pathSegments` and place a `target: "relpath"` rule with `onlyIfMissing` at the end of `regexRules` (e.g., `"pattern": "(?:^|/)([^/]+)/[^/]+$"`).
8. **Prefer standard namespaces** (`artist`, `group`, `parody`, `series`, `language`, `category`, `event`, etc.) using lowercase ASCII letters, `_`, and `-`.
9. **Trace every sample before presenting**: Expand `dirs`, `stem`, and `slashPath` for each sample path and verify the output `Title` and `Tags` through the exact pipeline (1. `pathSegments` → 2. `regexRules` → 3. `defaultTags` → 4. `stripBracketsFromTitle`).

---

## 7. Practical Pattern Examples

### Pattern A: Built-in Default Equivalent (Doujinshi / General Filenames)

Handles `(C108) [Circle (Artist)] Title.cbz` and `[Artist] Title.cbz`.

```json
{
  "stripBracketsFromTitle": true,
  "pathSegments": [],
  "regexRules": [
    {
      "name": "leading-event",
      "target": "filename",
      "pattern": "^\\(([^()]+)\\)",
      "namespace": "event"
    },
    {
      "name": "group-and-artist",
      "target": "filename",
      "pattern": "\\[([^\\[\\]()]+?)\\s*\\(([^()]+?)\\)\\]",
      "groups": {
        "1": "group",
        "2": "artist"
      }
    },
    {
      "name": "artist-only-bracket",
      "target": "filename",
      "pattern": "\\[([^\\[\\]()]+?)\\]",
      "namespace": "artist",
      "onlyIfMissing": ["artist", "group"]
    }
  ],
  "defaultTags": []
}
```

### Pattern B: Folder Hierarchy (`<category>/<artist>/<title>.cbz`)

For libraries organized by directories with clean, bracket-free filenames.

```json
{
  "stripBracketsFromTitle": false,
  "pathSegments": [
    {
      "index": 0,
      "namespace": "category",
      "ignore": ["unsorted", "inbox", "raw"]
    },
    {
      "index": -1,
      "namespace": "artist",
      "ignore": ["various", "anthology", "unknown"]
    }
  ],
  "regexRules": [],
  "defaultTags": []
}
```

> **Caveat**: On a 1-folder-deep path (e.g., `commercial/Title.cbz`), both `index: 0` and `index: -1` point to `"commercial"`. For mixed-depth libraries, use `target: "relpath"` with explicit depth matching as shown in Pattern C.

### Pattern C: Filename First + Parent Folder Fallback (Hybrid)

Uses `[Circle (Artist)]` or `[Artist]` from the filename when present, and falls back to the immediate parent folder as `artist` only for paths at least 2 folders deep.

```json
{
  "stripBracketsFromTitle": true,
  "pathSegments": [
    {
      "index": 0,
      "namespace": "category",
      "ignore": ["unsorted", "inbox", "raw"]
    }
  ],
  "regexRules": [
    {
      "name": "leading-event",
      "target": "filename",
      "pattern": "^\\(([^()]+)\\)",
      "namespace": "event"
    },
    {
      "name": "group-and-artist",
      "target": "filename",
      "pattern": "\\[([^\\[\\]()]+?)\\s*\\(([^()]+?)\\)\\]",
      "groups": {
        "1": "group",
        "2": "artist"
      }
    },
    {
      "name": "artist-only-bracket",
      "target": "filename",
      "pattern": "\\[([^\\[\\]()]+?)\\]",
      "namespace": "artist",
      "onlyIfMissing": ["artist", "group"]
    },
    {
      "name": "parent-dir-as-artist-fallback",
      "target": "relpath",
      "pattern": "^[^/]+/([^/]+)/[^/]+$",
      "namespace": "artist",
      "onlyIfMissing": ["artist"]
    }
  ],
  "defaultTags": []
}
```

### Pattern D: Parody, Language & Full-Width Brackets

Handles names like `(C108) [Circle (Artist)] Title (Parody) [English].cbz` or `【Official】Series Vol.01.cbz`.

```json
{
  "stripBracketsFromTitle": true,
  "pathSegments": [
    {
      "index": 0,
      "namespace": "category",
      "ignore": ["inbox", "unsorted"]
    }
  ],
  "regexRules": [
    {
      "name": "leading-event",
      "target": "filename",
      "pattern": "^\\(([^()]+)\\)",
      "namespace": "event"
    },
    {
      "name": "group-and-artist",
      "target": "filename",
      "pattern": "\\[([^\\[\\]()]+?)\\s*\\(([^()]+?)\\)\\]",
      "groups": {
        "1": "group",
        "2": "artist"
      }
    },
    {
      "name": "artist-only-bracket",
      "target": "filename",
      "pattern": "\\[([^\\[\\]()]+?)\\]",
      "namespace": "artist",
      "onlyIfMissing": ["artist", "group"]
    },
    {
      "name": "language-tag",
      "target": "filename",
      "pattern": "(?i)\\[(japanese|english|chinese)\\]",
      "namespace": "language"
    },
    {
      "name": "trailing-parody-paren",
      "target": "filename",
      "pattern": ".+\\(([^()]+)\\)(?:\\s*\\[[^\\[\\]]+\\])*\\s*$",
      "namespace": "parody"
    },
    {
      "name": "fullwidth-bracket-tag",
      "target": "filename",
      "pattern": "【([^【】]+)】",
      "namespace": "tag"
    }
  ],
  "defaultTags": []
}
```

### Extraction Trace Example (with Pattern C)

| Input Relative Path (`relPath`) | Generated `Title` (New Scan) | Extracted `auto` Tags |
| :--- | :--- | :--- |
| `doujinshi/(C108) [Atelier Minazuki (Aoi Minazuki)] Watercolor.cbz` | `Watercolor` | `category:doujinshi`, `event:C108`, `group:Atelier Minazuki`, `artist:Aoi Minazuki` |
| `commercial/Haru Sakurai/Starlit Library Vol.1.cbz` | `Starlit Library Vol.1` | `category:commercial`, `artist:Haru Sakurai` |
| `unsorted/[Taro Tanaka] Short Stories.cbz` | `Short Stories` | `artist:Taro Tanaka` (`unsorted` excluded via `ignore`) |
| `Poem.cbz` | `Poem` | (none) |

### Pattern E: Mixed Depth + Leading Dates + Trailing Page Count Stripping + `keepTitleIf` + `testCases` (Recommended)

Combines `comics/<artist>/...` (folder = artist) and `artbooks/[artist] ...` (filename prefix = artist), extracts and strips leading `YYYY-MM(-DD)` dates (preserving date-only or `Part 10`-only titles via `keepTitleIf`), and strips trailing `[120P]` without tagging. See [rules.example.json](../rules.example.json) for the complete ready-to-use example.

---

### Pattern F: Photo Collections Coexisting with Pattern E

For real-photo archives stored as `photo/<Studio>/<Person> - <Title>.cbz` alongside an existing Pattern E library, add only three `relpath`-scoped rules (see `photo-person-first`, `photo-person-second`, and `photo-date-after-person` in [rules.example.json](../rules.example.json)):

- The studio folder needs no new rule: the existing `folder-artist-fallback` already tags the second path segment as `artist`, so photo studios and comic authors share the creator-side `artist` namespace.
- `person` is a new custom namespace for the photographed subject, kept separate from `artist` (creator). Only the first one or two names before the ` - ` separator are extracted automatically; a third person or a person in a separator-less filename (treated wholly as the title) is added manually in the UI.
- Titles are intentionally not stripped: `photo-person-*` rules tag without `stripFromTitle`, so the display title remains `Person - Title`. A generic title-stripping rule would also cut subtitles in other categories (e.g. `Title - Part 2`), which the coexisting test cases in `rules.example.json` guard against.
- The category folder name is matched literally as `photo`; change the prefix in the three rules if your top-level folder differs. The depth is fixed at `photo/<Studio>/<file>` — deeper paths simply fall back to title-only extraction.

Spelling variants of person/studio names are unified with the tag merge UI (Settings/Tags → convert & merge) rather than by renaming files; merges are permanent, so only merge names that are certainly the same person.

---

## 8. Verifying Your Rules

1. **Validate via CLI before restarting (no DB changes)**:
   ```bash
   # Validate syntax/regexes and run embedded testCases in rules.json
   nana test-rules --rules ./rules.json

   # Dry-run a single path
   nana test-rules --rules ./rules.json --path "comics/Author One/2024-10 Part 10.cbz"

   # Dry-run real archives under a content directory (first 20 files)
   nana test-rules --rules ./rules.json --content ./content --limit 20
   ```
   - Exits non-zero and prints diffs on syntax errors, unknown fields, unsupported RE2 constructs, or `testCases` mismatches.
2. Save the file to `<NANA_DATA_DIR>/rules.json` (or point `NANA_RULES_PATH` to it) and restart `nana`.
3. **Single-Archive Preview (without modifying DB)**:
   - Open an archive's detail sheet in the Web UI and click **Re-extract metadata from path rules → Preview Extraction from Path**.
   - Or call the API directly:
     ```bash
     # Preview only (does not modify DB)
     curl -X POST "http://localhost:8080/api/v1/archives/<ARCHIVE_ID>/extract-metadata" \
       -H "Content-Type: application/json" -d '{"apply": false}'

     # Apply immediately to one archive (updates auto title and auto tags)
     curl -X POST "http://localhost:8080/api/v1/archives/<ARCHIVE_ID>/extract-metadata" \
       -H "Content-Type: application/json" -d '{"apply": true}'
     ```
4. **Bulk-Apply to the Entire Library**:
   - Run **Settings → Reapply Path Rules** in the Web UI, or:
     ```bash
     curl -X POST "http://localhost:8080/api/v1/library/reapply-rules"
     ```
   - Track the returned job via `GET /api/v1/jobs/<JOB_ID>` (the response carries the job `id`).
