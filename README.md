# nana

A modern comic reader for mobile and desktop, packaged as a single static Go + SQLite binary or container (5-language UI, lightweight PWA).
The React + Vite SPA is embedded into a Pure Go (`CGO_ENABLED=0`) server, delivering zero-extraction CBZ/ZIP streaming, WebP thumbnail generation, and SQLite FTS5 full-text search in a single process.

## Features

- **Library Browsing**: Grid and detailed list views, virtual scrolling, search with tag autocomplete (AND / NOT / exact match `$` / SQLite FTS5 `trigram` with CJK support), filters, natural sorting, customizable Home Shelves (continue reading, recently added, favorites, custom search shelves, random picks, and random artist shelves)
- **Organization**: Favorites, reading history, tag & artist directories, global hidden tags (single & bulk visibility rules), tag merge & bulk conversion (with permanent alias mapping), and table of contents (TOC)
- **Unified 3-Mode Reader**: Single page (RTL / LTR), 2-page spread (cover offset & automatic solo display for wide pages), continuous vertical scroll (with or without gaps), auto-scroll, and quick page thumbnail strip
- **Operations & Automation**: CBZ / ZIP and image-folder archive support, path-based auto-tagging via `rules.json` (preserving manual edits, tagger tags, and suppressed tags), hybrid differential library scanning with real-time `fsnotify` watching, missing-archive grace period & cleanup, archive upload & deletion, custom cover page selection, one-click SQLite online backup (`VACUUM INTO`), and LANraragi `backup.json` migration CLI (`nana import-lrr`)
- **Multilingual UI**: Full localization in 5 languages (English, Japanese, Simplified Chinese, Traditional Chinese, and Korean) with automatic browser language detection (`System` / `English` / `日本語` / `简体中文` / `繁體中文` / `한국어`)

## Quick Start (Docker Compose)

Copy [compose.example.yml](compose.example.yml) to `compose.yml`, create the local directories, verify `user:` matches your host UID:GID (`id -u` / `id -g`), and start the container:

```bash
cp compose.example.yml compose.yml
mkdir -p content data
docker compose up -d --build
```

To use the prebuilt multi-architecture image (`linux/amd64`, `linux/arm64`) published to GitHub Container Registry (GHCR) by `.github/workflows/docker.yml`, replace `build: .` in `compose.yml` with `image: ghcr.io/<owner>/<repo>:latest` and run `docker compose up -d`. (On the first publish, set the package visibility to **Public** under your GitHub repository's **Packages → Package settings** if needed.)

Then open `http://<host>:8080/` in your browser.

> **Operational Notes**
> - **Container Permissions**: The container image runs as `nonroot` (`65532:65532`). When using bind mounts (`./data:/data`, `./content:/content`), create the directories beforehand and set `user: "<uid>:<gid>"` in `compose.yml` to match your host user (or `chown -R 65532:65532 ./data`). If you prefer a Docker named volume for `/data` (e.g. `nana_data:/data`), you can omit `user:`.
> - **SQLite Storage**: `NANA_CONTENT_DIR` (your CBZ/ZIP library) works over NAS / SMB / NFS mounts, but `NANA_DATA_DIR` (`nana.db` and thumbnail cache) **must** be placed on a local disk. On SMB/NFS mounts, setting `NANA_WATCH_FS=false` is recommended.
> - **Access Control**: `nana` is designed for personal use and does not include built-in authentication. When exposing it outside your local network, protect it with a VPN (e.g., Tailscale) or reverse-proxy authentication.

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8080` | HTTP listening port for `nana` |
| `NANA_CONTENT_DIR` | `/content` | Directory containing CBZ / ZIP comic archives and image folders |
| `NANA_DATA_DIR` | `/data` | Directory for SQLite DB (`nana.db`) and WebP thumbnails |
| `NANA_DB_PATH` | `<NANA_DATA_DIR>/nana.db` | SQLite database file path |
| `NANA_THUMB_DIR` | `<NANA_DATA_DIR>/thumbs` | Thumbnail cache directory |
| `NANA_RULES_PATH` | (auto-detected: `<NANA_DATA_DIR>/rules.json`) | Path-based metadata rules JSON file (Spec: [docs/rules.md](docs/rules.md) / Example: [rules.example.json](rules.example.json)) |
| `NANA_SCAN_INTERVAL` | `10m` | Periodic differential scan interval (`0` to disable) |
| `NANA_WATCH_FS` | `true` | Enable or disable real-time `fsnotify` directory watching |
| `NANA_THUMB_WORKERS` | `min(GOMAXPROCS, 4)` | Concurrent worker count for scanning and thumbnail generation |
| `NANA_PAGE_CACHE_MB` | `512` | Disk cache limit (MB) for on-demand page thumbnails |
| `NANA_ZIP_CACHE_ENTRIES` | `48` | Max open ZIP archive handles kept in the LRU cache (`>= 4`) |
| `NANA_SQLITE_MAX_MEM_MB` | `32` | Per-connection SQLite memory cap (MB, `>= 16`) |
| `NANA_SQLITE_READERS` | `4` | SQLite reader pool connection count (`1`–`16`) |
| `NANA_ARCHIVES_PER_PAGE` | `100` | Default archive page size (`10`–`1000`) |
| `NANA_MAX_UPLOAD_MB` | `2048` | Maximum upload archive size (MB, `>= 1`) |
| `NANA_STATIC_DIR` | (empty) | When set, serves static frontend files from this directory instead of the embedded bundle |
| `NANA_LOG_LEVEL` | `info` | Log verbosity (`debug`/`info`/`warn`/`error`) sent to stdout |

## API (v1)

The HTTP API is served under `/api/v1` and described by an OpenAPI 3.1 document:

- Canonical spec (committed): `api/openapi.yaml` — regenerate from the Huma operation types with `go test ./internal/api -run TestOpenAPISpecSnapshot -update-spec` (never edit by hand).
- Live spec: `GET /api/v1/openapi.yaml` (JSON variant: `/api/v1/openapi.json`). There is no interactive docs UI.
- Frontend types: `web/src/api/generated/openapi.d.ts`, regenerated with `pnpm --dir web generate:api`.

There is no built-in authentication: serve the API only on a trusted LAN or VPN, or behind an authenticating reverse proxy. All timestamps are Unix seconds (`int64`).

The former unversioned `/api/*` endpoints have been removed; API clients must use the `/api/v1/*` paths and response shapes documented above.

## Migrating from LANraragi

Use a `backup.json` exported from the LANraragi admin panel to bulk-import titles, tags, summaries, reading progress, unread flags, table of contents (TOC), and favorites (from static favorite categories). Other categories and Tankoubons are skipped. Double-encoded UTF-8 strings from LANraragi are automatically repaired:

```bash
nana import-lrr --backup /path/to/backup.json --content /content --data /data
```

## Usage

### Mobile (PWA)
- Choose **"Add to Home Screen"** from your browser menu to launch `nana` as a full-screen standalone app without an address bar.
- In the reader, **tap left/right or swipe** to turn pages, **tap the center** to toggle the top/bottom HUD, and **pinch or double-tap** to zoom.

### Desktop Keyboard Shortcuts (Reader)

| Input | Action |
| :--- | :--- |
| `←` / `→` / `A` / `D` | Turn pages (automatically adapts to RTL / LTR direction) |
| `↑` / `↓` | Smooth scroll in continuous vertical mode |
| `Space` / `PageDown` / `PageUp` | Go to next / previous page or vertical step (`Shift + Space` steps backward) |
| Mouse wheel | Turn pages (when image fit is set to "Fit Screen") |
| `O` | Toggle cover offset in 2-page spread mode |
| `F` | Toggle fullscreen |
| `Esc` | Dismiss active panel / stop auto-scroll / return to library |

### Data & Settings Storage
- Library metadata, reading progress, favorites, tag visibility and merge aliases, TOCs, and server preferences (such as Home shelf layout) are stored in **server-side SQLite (`nana.db`)** (downloadable as a `.db` backup from Settings).
- Appearance and reader preferences (theme, language, grid density, reading mode, auto-scroll, etc.) are stored **per device in browser `localStorage`** (can be exported and imported as JSON from Settings).

## Local Development (No Docker Required)

Because `nana` compiles to a Pure Go single binary, you can run it directly against the local `./debug` playground (`./debug/content` and `./debug/data`) without Docker.

Prerequisites: Go 1.27+ / Node.js 22.12+ / pnpm

### 1. Build the Frontend (First Run & After Frontend Changes)

Because the SPA is embedded via `//go:embed all:dist`, generate `internal/web/dist/` first after cloning or modifying `web/`:

```bash
pnpm --dir web install
pnpm --dir web build
```

### 2. Run the Go Server

Bash (Linux / macOS / Git Bash):

```bash
NANA_CONTENT_DIR=./debug/content NANA_DATA_DIR=./debug/data PORT=8080 go run ./cmd/nana
```

PowerShell (Windows):

```powershell
$env:NANA_CONTENT_DIR="./debug/content"; $env:NANA_DATA_DIR="./debug/data"; $env:PORT="8080"; go run ./cmd/nana
```

Open `http://localhost:8080` in your browser.

### 3. Frontend HMR Development (Optional)

While the Go server is running on `:8080`, start Vite in a separate terminal (`http://localhost:5173` automatically proxies `/api` to `http://127.0.0.1:8080`):

```bash
pnpm --dir web dev
```

### 4. Try CLI Commands Against `./debug`

```bash
# Dry-run path metadata rule extraction
go run ./cmd/nana test-rules --content ./debug/content

# Test LANraragi backup migration locally
go run ./cmd/nana import-lrr --backup ./debug/lanraragi/backup.json --content ./debug/content --data ./debug/data
```

### Testing & Verification

Note: On a fresh clone, run `pnpm --dir web build` first so `internal/web/dist/` exists for `//go:embed all:dist` before running Go checks.

```bash
go vet ./...
go test ./...
pnpm --dir web typecheck
pnpm --dir web lint
pnpm --dir web test
```

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
