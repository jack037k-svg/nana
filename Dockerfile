# syntax=docker/dockerfile:1

# Stage 1: Build React + Vite SPA
FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12-alpine AS pnpm

FROM --platform=$BUILDPLATFORM node:26-alpine AS web-builder
WORKDIR /src/web
COPY --from=pnpm /opt/pnpm /opt/pnpm
ENV PATH="/opt/pnpm:$PATH" \
    npm_config_store_dir="/pnpm/store"
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm run build

# Stage 2: Build static Pure-Go binary with embedded SPA + SQLite + WebP
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS go-builder
ARG TARGETOS=linux
ARG TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY --from=web-builder /src/internal/web/dist ./internal/web/dist
RUN --mount=type=cache,id=go-build,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/nana ./cmd/nana \
    && mkdir -p /out/content /out/data

# Stage 3: Minimal distroless runtime (~20MB)
FROM gcr.io/distroless/static-debian13:nonroot
WORKDIR /
COPY --from=go-builder /out/nana /nana
COPY --from=go-builder --chown=65532:65532 /out/content /content
COPY --from=go-builder --chown=65532:65532 /out/data /data
ENV PORT=8080 \
    NANA_CONTENT_DIR=/content \
    NANA_DATA_DIR=/data
EXPOSE 8080
VOLUME ["/content", "/data"]
ENTRYPOINT ["/nana"]
