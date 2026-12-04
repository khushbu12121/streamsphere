# syntax=docker/dockerfile:1.7
# Build context: repository root (npm workspaces).
FROM node:22-alpine AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace apps/api --include-workspace-root --no-audit --no-fund

FROM deps AS build
COPY apps/api apps/api
RUN npm run build -w apps/api \
 && mkdir -p apps/api/dist/db/migrations \
 && cp apps/api/src/db/migrations/*.sql apps/api/dist/db/migrations/ \
 && npm prune --omit=dev --workspace apps/api --include-workspace-root

FROM node:22-alpine AS runtime
ENV NODE_ENV=production PORT=4000 SAMPLE_MEDIA_DIR=/app/sample-media
WORKDIR /app
RUN apk add --no-cache tini wget
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/package.json ./package.json
COPY apps/api/openapi.yaml ./openapi.yaml
COPY sample-media ./sample-media
RUN mkdir -p /data/storage /data/work && chown -R node:node /data
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 CMD wget -qO- http://127.0.0.1:4000/health || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/server.js"]
