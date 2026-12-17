# syntax=docker/dockerfile:1
# Multi-arch (linux/amd64, linux/arm64) Web container for Image Studio.
# Runtime stage ships zero npm dependencies (pure Node 24 stdlib + static Vite bundle).

FROM node:24-bookworm-slim AS web-builder
WORKDIR /build

COPY package.json ./package.json
COPY scripts/generate-build-info.mjs ./scripts/generate-build-info.mjs
COPY web/package.json web/package-lock.json ./web/

RUN npm --prefix web ci --no-audit --no-fund

COPY web ./web

ARG BUILD_GIT_TAG=""
ARG BUILD_GIT_COMMIT_SHA=""
ARG BUILD_GIT_BRANCH=""
ARG BUILD_CHANNEL=""
RUN BUILD_GIT_TAG="${BUILD_GIT_TAG}" \
    BUILD_GIT_COMMIT_SHA="${BUILD_GIT_COMMIT_SHA}" \
    BUILD_GIT_BRANCH="${BUILD_GIT_BRANCH}" \
    BUILD_CHANNEL="${BUILD_CHANNEL}" \
    node scripts/generate-build-info.mjs && \
    npm --prefix web run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8798 \
    STATIC_DIR=/app/web/dist \
    CONFIG_PATH=/data/image-studio.config.json \
    BUILD_INFO_PATH=/app/build-info.json

RUN mkdir -p /data /app/.local && chown node:node /data /app/.local && chmod 0700 /data /app/.local

COPY --chown=node:node --from=web-builder /build/package.json /app/package.json
COPY --chown=node:node --from=web-builder /build/build-info.json /app/build-info.json
COPY --chown=node:node desktop/server.mjs /app/desktop/server.mjs
COPY --chown=node:node desktop/lib /app/desktop/lib
COPY --chown=node:node desktop/providers /app/desktop/providers
COPY --chown=node:node deploy/guardian-sidecar.mjs deploy/studio-backup.mjs /app/deploy/
COPY --chown=node:node scripts/lib/source-bundle.mjs /app/scripts/lib/source-bundle.mjs
COPY --chown=node:node web/shared /app/web/shared
COPY --chown=node:node --from=web-builder /build/web/dist /app/web/dist
COPY --chown=node:node --from=web-builder /build/web/ops-dist /app/web/ops-dist
COPY --chown=node:node deploy/check-saas.mjs /app/deploy/

USER node
EXPOSE 8798

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8798)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "desktop/server.mjs"]
