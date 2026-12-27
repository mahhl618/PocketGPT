# Multi-stage Dockerfile for PocketGPT (Node 22 + built-in node:sqlite + optional Python 3 sandbox)
FROM node:22-slim AS builder

WORKDIR /src
RUN corepack enable

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY server/package.json ./server/
COPY web/package.json ./web/

RUN pnpm install --frozen-lockfile

COPY server ./server
COPY web ./web

RUN pnpm build

FROM node:22-slim AS runtime

LABEL org.opencontainers.image.title="PocketGPT" \
      org.opencontainers.image.description="Minimalist, ultra-lightweight self-hosted personal AI learning workbench" \
      org.opencontainers.image.licenses="LicenseRef-MITNC-1.1"

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /src/server/dist/server.mjs /app/server.mjs
COPY --from=builder /src/web/dist /app/web

RUN mkdir -p /data/db /data/uploads /data/StudyVault \
    && chown -R node:node /app /data

ENV NODE_ENV=production \
    PORT=3080 \
    HOST=0.0.0.0 \
    POCKET_GPT_WEB_DIR=/app/web \
    POCKET_GPT_DATA_DIR=/data/db \
    POCKET_GPT_UPLOADS_DIR=/data/uploads \
    POCKET_GPT_VAULT_DIR=/data/StudyVault

USER node

EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "/app/server.mjs"]
