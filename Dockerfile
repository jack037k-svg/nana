# syntax=docker/dockerfile:1

# Stage 1: Build React + Vite SPA
FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12-alpine AS pnpm

FROM --platform=$BUILDPLATFORM node:26-alpine AS web-builder
WORKDIR /src/web
COPY --from=pnpm --link /opt/pnpm /opt/pnpm
ENV PATH="/opt/pnpm:$PATH" \
    CI=true \
    npm_config_store_dir="/pnpm/store"
COPY --link web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prefer-offline
COPY --link web/ ./
RUN pnpm run build

# Stage 2: Build static Pure-Go binary with embedded SPA + SQLite + WebP
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS go-builder
WORKDIR /src
RUN mkdir -p /out/content /out/data
COPY --link go.mod go.sum ./
RUN --mount=type=cache,id=go-mod,target=/go/pkg/mod \
    go mod download
COPY --link cmd/ ./cmd/
COPY --link internal/ ./internal/
COPY --from=web-builder --link /src/internal/web/dist ./internal/web/dist
ARG TARGETOS=linux
ARG TARGETARCH
RUN --mount=type=cache,id=go-mod,target=/go/pkg/mod \
    --mount=type=cache,id=go-build,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/nana ./cmd/nana

# Stage 3: Minimal distroless runtime (~20MB)
FROM gcr.io/distroless/static-debian13:nonroot
WORKDIR /
COPY --from=go-builder --link /out/nana /nana
COPY --from=go-builder --link --chown=65532:65532 /out/content /content
COPY --from=go-builder --link --chown=65532:65532 /out/data /data
ENV PORT=8080 \
    NANA_CONTENT_DIR=/content \
    NANA_DATA_DIR=/data
EXPOSE 8080
VOLUME ["/content", "/data"]
ENTRYPOINT ["/nana"]
