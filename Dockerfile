# Stage 1: Build React + Vite SPA
FROM --platform=$BUILDPLATFORM node:24-alpine AS web-builder
WORKDIR /src/web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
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
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w" -o /out/nana ./cmd/nana

# Stage 3: Minimal distroless runtime (~20MB)
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /
COPY --from=go-builder /out/nana /nana
ENV PORT=8080 \
    NANA_CONTENT_DIR=/content \
    NANA_DATA_DIR=/data
EXPOSE 8080
VOLUME ["/content", "/data"]
ENTRYPOINT ["/nana"]
